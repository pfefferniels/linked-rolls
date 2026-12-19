import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import * as path from 'path'
import { featuresOf, measuringSoftwareOf } from '../src/model/RollCopy'
import { HoleChain } from '../src/model/Feature'
import { HoleAnalysis, MusicHole, readFromHoleAnalysis, SetAsideHole } from '../src/readers/holeAnalysis'
import { holeAnalysisOfAton, readFromStanfordAton } from '../src/readers/stanfordAton'
import { inMillimeters, px, track } from '../src/model/Quantity'

const aton = readFileSync(path.join(__dirname, 'fixtures', 'mf320jq4997_analysis.txt'), 'utf8')

/** One pixel in a hundredth of an inch, so that pixels are easy to count in millimetres. */
const DPI = 100

/** A punch on `track`, from `row` for `length` rows, as the parser measures one. */
const hole = (track: number, row: number, length = 10, noteOff?: number): MusicHole => ({
    row, column: track * 20 + 5, length, width: 10, area: length * 10,
    centroidRow: row + length / 2, centroidColumn: track * 20 + 10,
    perimeter: 2 * (length + 10), circularity: 0.8,
    track,
    ...(noteOff !== undefined && { noteOff })
})

/** A hole set aside, without a track, for `reason`. */
const setAside = ({ track: _, ...rest }: MusicHole, reason: string, width = rest.width): SetAsideHole =>
    ({ ...rest, width, reason })

/** An analysis of an image 2000 columns wide, on a grid of 20 px from column 10. */
const analysis = (holes: MusicHole[], others: Partial<HoleAnalysis> = {}): HoleAnalysis => ({
    image: { width: 2000, length: 10000, dpi: DPI },
    paper: { width: 1990, hardMarginBass: 5, hardMarginTreble: 5 },
    trackerGrid: { separation: 20, offset: 10 },
    holes,
    setAside: [],
    tears: { bass: [], treble: [] },
    ...others
})

const chainsOf = (copy: ReturnType<typeof readFromHoleAnalysis>) =>
    featuresOf(copy)
        .filter((feature): feature is HoleChain => feature.type === 'HoleChain')
        .map(chain => [chain.vertical.from, chain.horizontal.from, chain.horizontal.to])

const mmOf = (pixels: number) => inMillimeters(px(pixels), DPI)

/** The same copy, but for the ids it is given afresh each time it is read. */
const withoutIds = (value: unknown) =>
    JSON.parse(JSON.stringify(value, (key, v) => key === 'id' && typeof v === 'string' ? '' : v))

describe('the analysis an ATON file holds', () => {
    const read = holeAnalysisOfAton(aton)

    it('keeps the holes in the order of the file, with their tracks', () => {
        expect(read.holes.length).toBeGreaterThan(0)
        expect(read.holes.every(hole => Number.isInteger(hole.track))).toBe(true)
        expect(read.holes[0]).toMatchObject({ row: expect.any(Number), column: expect.any(Number), length: expect.any(Number), width: expect.any(Number) })
    })

    it('gives an off time to the holes that head a note, and to no other', () => {
        const heads = read.holes.filter(hole => hole.noteOff !== undefined)
        expect(heads.length).toBeGreaterThan(0)
        expect(heads.length).toBeLessThan(read.holes.length)
        expect(heads.every(hole => hole.noteOff! > hole.row)).toBe(true)
    })

    it('states the date in ISO 8601 and the grid', () => {
        expect(read.date).toEqual(new Date('Fri May 24 18:13:08 2019').toISOString())
        expect(read.trackerGrid.separation).toBeCloseTo(37.7646, 4)
        expect(read.image.dpi).toBeGreaterThan(0)
    })

    it('names no software where the file names none', () => {
        expect(read).not.toHaveProperty('software')
        const named = holeAnalysisOfAton(aton.replace('@SOFTWARE_DATE:', '@HOLE_SOFTWARE:\thttps://github.com/pianoroll/roll-image-parser\n@SOFTWARE_DATE:'))
        expect(named.software).toEqual({ name: 'https://github.com/pianoroll/roll-image-parser', version: 'Mar 26 2019 16:32:26' })
    })

    it('leaves out what a file does not state', () => {
        const bare = holeAnalysisOfAton(aton.replace(/^@HOLE_OFFSET:.*$/m, '').replace(/^@ANALYSIS_DATE:.*$/m, ''))
        expect(bare.trackerGrid).not.toHaveProperty('offset')
        expect(bare).not.toHaveProperty('date')
    })

    it('is what readFromStanfordAton reads', () => {
        expect(withoutIds(readFromStanfordAton(aton))).toEqual(withoutIds(readFromHoleAnalysis(holeAnalysisOfAton(aton))))
    })
})

describe('reading a copy from a hole analysis', () => {
    const at = { trackShift: track(0) }

    it('chains the holes of a track no further apart than the bridge', () => {
        // 1.7 mm is 6.7 px at 100 dpi: the first gap is bridged, the second is not.
        const copy = readFromHoleAnalysis(analysis([hole(20, 100, 10, 120), hole(20, 116), hole(20, 140, 10, 150)]), at)
        expect(chainsOf(copy)).toEqual([[20, mmOf(100), mmOf(126)], [20, mmOf(140), mmOf(150)]])
    })

    it('puts a punch it set aside on the track its column falls on', () => {
        const copy = readFromHoleAnalysis(analysis([hole(20, 100, 10, 110)], { setAside: [setAside(hole(30, 200), 'aspect')] }), at)
        expect(chainsOf(copy)).toEqual([[20, mmOf(100), mmOf(110)], [30, mmOf(200), mmOf(210)]])
    })

    it('takes what it set aside wider than a track for torn paper', () => {
        const copy = readFromHoleAnalysis(analysis([hole(20, 100, 10, 110)], { setAside: [setAside(hole(30, 200), 'wide', 25)] }), at)
        expect(chainsOf(copy)).toEqual([[20, mmOf(100), mmOf(110)]])
    })

    it('lets a speck lengthen a chain but make none of its own', () => {
        const specks = [setAside(hole(20, 112, 2), 'small'), setAside(hole(40, 300, 2), 'small')]
        const copy = readFromHoleAnalysis(analysis([hole(20, 100, 10, 110)], { setAside: specks }), at)
        expect(chainsOf(copy)).toEqual([[20, mmOf(100), mmOf(114)]])
    })

    it('reads the grid off the holes where the analysis does not state it', () => {
        const copy = readFromHoleAnalysis(analysis([hole(20, 100, 10, 110)], { trackerGrid: { separation: 20 } }), at)
        expect(copy.measurements.trackCalibration?.offset).toEqual(10)
    })

    it('reads the edge tears, by edge and in millimetres', () => {
        const tear = { row: 500, column: 0, length: 50, width: 40, area: 900 }
        const copy = readFromHoleAnalysis(analysis([hole(20, 100, 10, 110)], { tears: { bass: [tear], treble: [] } }), at)
        expect(copy.conditions).toEqual([{
            conditionType: 'torn', edge: 'bass',
            horizontal: { unit: 'mm', from: mmOf(500), to: mmOf(550) },
            depth: { value: mmOf(40), unit: 'mm' }
        }])
    })

    it('points at the scan it is given, and at Stanford\'s where the analysis names a DRUID', () => {
        const elsewhere = readFromHoleAnalysis(analysis([hole(20, 100, 10, 110)]), { ...at, scan: 'https://example.org/iiif/roll' })
        expect(elsewhere.scan).toEqual('https://example.org/iiif/roll')
        expect(featuresOf(elsewhere)[0]).not.toHaveProperty('depiction')

        const stanford = readFromHoleAnalysis(analysis([hole(20, 100, 10, 110)], { druid: 'gg384dv5303' }), at)
        expect(stanford.scan).toContain('gg384dv5303')
        expect(featuresOf(stanford)[0]).toHaveProperty('depiction')
    })

    it('records the software and the day where the analysis names both', () => {
        const dated = readFromHoleAnalysis(analysis([hole(20, 100, 10, 110)], {
            software: { name: 'https://github.com/pfefferniels/roll-image-parser', version: '66021ec' },
            date: '2026-12-19T12:00:00Z'
        }), at)
        expect(measuringSoftwareOf(dated)).toEqual([{ name: 'https://github.com/pfefferniels/roll-image-parser', version: '66021ec' }])

        const undated = readFromHoleAnalysis(analysis([hole(20, 100, 10, 110)], { software: { name: 'x' } }), at)
        expect(measuringSoftwareOf(undated)).toEqual([])
    })
})
