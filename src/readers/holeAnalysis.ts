import { v4 } from "uuid";
import { HoleChain } from "../model/Feature.js";
import { RollCopy, Tear } from "../model/RollCopy.js";
import { assignDate, Measurement, ObjectAssumption } from "../model/Assumption.js";
import { TrackCalibration } from "../model/TrackCalibration.js";
import { systemOf, TrackerBar } from "../systems/TrackerBar.js";
import { welteT100 } from "../systems/welteT100/bar.js";
import { inMillimeters, inPixels, mean, Millimeters, mm, Pixels, pixelsPerInch, px, subtract, Track, track } from "../model/Quantity.js";
import { medianOf } from "../collation/statistics.js";

/**
 * Where a hole or a tear lies in the image, by the box around it: its
 * top row and leftmost column, counted in pixels from 0 at the image's
 * top left, how many rows it runs along the roll and how many columns
 * across it, and how many pixels it holds.
 * @category Sources
 */
export interface AnalysedBox {
    row: number
    column: number
    length: number
    width: number
    area: number
}

/**
 * A hole, with what the analysis measured of its shape. A hole that
 * heads a note has `noteOff`, the row where the note ends.
 * @category Sources
 */
export interface AnalysedHole extends AnalysedBox {
    centroidRow: number
    centroidColumn: number
    perimeter: number
    circularity: number
    noteOff?: number
}

/**
 * A hole read as music, on the track of the analysis's own numbering,
 * which counts from the bass edge of the image.
 * @category Sources
 */
export interface MusicHole extends AnalysedHole {
    track: number
}

/**
 * A hole the analysis took for a punch at first and set aside: as too
 * small ('small'), too wide for its length ('aspect'), and the like.
 * @category Sources
 */
export interface SetAsideHole extends AnalysedHole {
    reason?: string
}

/**
 * What an analysis of a scan found: the holes of a roll and its edge
 * tears, in pixels of the image, as roll-image-parser writes them in
 * JSON (`tiff2holes --json`), and as Stanford's ATON files say them
 * (see `holeAnalysisOfAton`).
 * @category Sources
 */
export interface HoleAnalysis {
    /** The software that made the analysis. */
    software?: { name: string, version?: string }
    /** When the analysis was made, in ISO 8601. */
    date?: string
    /** The Stanford Digital Repository id of the scan, where it is one of theirs. */
    druid?: string
    /** The roll type the analysis took the roll for, in the parser's terms. */
    rollType?: string
    /** The green value from which a pixel counted as light through a hole. */
    threshold?: number
    /** The MD5 sum of the image's green channel, to tell the scan by. */
    greenMD5?: string
    /** The image's size and its resolution along the roll. */
    image: { width: number, length: number, dpi: number }
    /** The paper's width and how far either edge lies from the edge of the image, at its narrowest. */
    paper: { width: number, hardMarginBass: number, hardMarginTreble: number }
    /** The distance between the centres of two neighbouring tracks, and where the grid lies across the image. */
    trackerGrid: { separation: number, offset?: number }
    /** The holes read as music, in the order of the analysis. */
    holes: MusicHole[]
    /** The holes set aside. */
    setAside: SetAsideHole[]
    /** The edge tears on either side. */
    tears: { bass: AnalysedBox[], treble: AnalysedBox[] }
}

/** The hole on the track its column falls on: what the parser sets aside carries no track number of its own. */
const onItsTrack = (hole: SetAsideHole, calibration: TrackCalibration): MusicHole => ({
    ...hole,
    track: Math.round((hole.centroidColumn - calibration.offset) / calibration.separation)
})

/** Whether a hole set aside can be a punch at all: what is wider than a track is torn paper. */
const punchSized = (hole: SetAsideHole, calibration: TrackCalibration): boolean =>
    hole.width <= calibration.separation

/**
 * Whether a hole is a speck too small for a punch. The parser says so
 * of a hole it sets aside, and gives such a hole a note that ends
 * before it begins.
 */
const isSpeck = (hole: SetAsideHole): boolean =>
    hole.reason === 'small' || (hole.noteOff !== undefined && hole.noteOff <= hole.row)

/**
 * The holes the parser set aside that are punches all the same: one
 * that came out a little short, or skewed, still heads its note or
 * holds it together in the middle. They carry no track number of their
 * own, so the column says which track they sit on. What is wider than
 * a track is torn paper and is left out.
 */
const punchedSetAside = (holes: SetAsideHole[], calibration: TrackCalibration): MusicHole[] =>
    holes
        .filter(hole => punchSized(hole, calibration))
        .map(hole => onItsTrack(hole, calibration))

const mostFrequent = (values: number[]) => {
    const counts = values.reduce(
        (acc, value) => acc.set(value, (acc.get(value) || 0) + 1),
        new Map<number, number>()
    )
    return [...counts].sort(([, a], [, b]) => b - a)[0]?.[0]
}

/**
 * Only the first hole of a chain heads a note; the rest continue it.
 * The rewind perforation heads none, and it is the last thing punched
 * on the roll, so whatever the holes past the final note sit on is the
 * rewind track, in the scanner's own numbering.
 */
const rewindTrackIn = (holes: MusicHole[]) => {
    const lastMusical = holes.findLastIndex(hole => hole.noteOff !== undefined)
    const trailing = holes.slice(lastMusical + 1).map(hole => hole.track)
    return mostFrequent(trailing)
}

/**
 * The columns themselves, for a roll that punches its outermost
 * positions. A hole can only sit on a position the bar reads, so
 * columns spanning exactly as many positions as the bar has must run
 * from its first to its last, and the lowest column is position one.
 * Fewer columns leave the phase open and more mean something outside
 * the bar was measured, and neither settles anything.
 */
const spannedShiftIn = (holes: MusicHole[], bar: TrackerBar): Track | undefined => {
    const columns = holes.map(hole => hole.track).filter(Number.isFinite)
    if (columns.length === 0) return undefined

    const lowest = Math.min(...columns)
    return Math.max(...columns) - lowest + 1 === bar.trackCount ? track(1 - lowest) : undefined
}

/** The columns of the chains, each with how many chains it holds. */
const chainsByColumn = (holes: MusicHole[]): Map<number, number> => {
    const counts = new Map<number, number>()
    for (const hole of holes) {
        if (hole.noteOff !== undefined && Number.isFinite(hole.track)) counts.set(hole.track, (counts.get(hole.track) ?? 0) + 1)
    }
    return counts
}

/** How many chains a shift leaves on positions the bar does not read. */
const lostUnder = (columns: ReadonlyMap<number, number>, bar: TrackerBar) => (shift: number): number =>
    [...columns].reduce((sum, [column, chains]) => bar.meaningOf(track(column + shift)) ? sum : sum + chains, 0)

/**
 * The shifts that leave the fewest chains on positions the bar does not
 * read, and how many those leave there. A roll is punched for its bar,
 * so a shift that puts chains beside it is wrong by as much as it puts
 * there; one that keeps them all is right only where the columns span
 * the whole bar, and one of several otherwise.
 */
const fittingShiftsIn = (columns: ReadonlyMap<number, number>, bar: TrackerBar): { shifts: Track[], lost: number } => {
    if (columns.size === 0) return { shifts: [], lost: 0 }

    const lowest = Math.min(...columns.keys())
    const highest = Math.max(...columns.keys())
    // Every shift that still puts a column on the bar.
    const shifts = Array.from({ length: highest - lowest + bar.trackCount }, (_, i) => 1 - highest + i)
    const losses = shifts.map(lostUnder(columns, bar))
    const lost = Math.min(...losses)
    return { shifts: shifts.filter((_, i) => losses[i] === lost).map(shift => track(shift)), lost }
}

/**
 * The share of a roll's chains that may lie beside the bar without
 * calling the rewind into question: dust or a tear taken for a hole,
 * which an analysis has a few of, and far less than a shift off by a
 * track puts there.
 */
const STRAY_SHARE = 0.01

/**
 * Where the paper puts the bar: the positions lie centred between the
 * edges of the roll, so the column at the middle of the paper is the
 * middle of the bar. It is a measurement and comes out between two
 * positions as often as on one, which is why it only chooses among
 * shifts the holes admit. Nothing where the analysis does not say where
 * the paper lies in the image.
 */
const centredShiftIn = ({ image, paper, trackerGrid }: HoleAnalysis, bar: TrackerBar): number | undefined => {
    const { separation, offset } = trackerGrid
    if (offset === undefined) return undefined
    if (![image.width, paper.hardMarginBass, paper.hardMarginTreble, offset, separation].every(Number.isFinite) || separation <= 0) return undefined

    const middle = (paper.hardMarginBass + (image.width - paper.hardMarginTreble)) / 2
    return (bar.trackCount + 1) / 2 - (middle - offset) / separation
}

/**
 * How far the scanner's own hole numbering has to move to reach the
 * bar. The rewind perforation is the usual landmark, and is taken where
 * it leaves the chains on the bar, give or take a stray. It cannot
 * be told on every scan: a rewind slot punched in one piece is a chain
 * like any other and nothing trails the last attack, a stray hole past
 * the end is taken for it, and rolls carry punches after it, as Dyer's
 * T-98 scans do. There the holes themselves say which shifts keep them
 * on the bar, and where they admit several, the middle of the paper
 * chooses.
 */
const calibrationShiftIn = (analysis: HoleAnalysis, bar: TrackerBar): Track => {
    const { holes } = analysis
    const columns = chainsByColumn(holes)
    const chains = [...columns.values()].reduce((sum, count) => sum + count, 0)
    const fitting = fittingShiftsIn(columns, bar)

    const rewind = rewindTrackIn(holes)
    const byRewind = rewind === undefined ? undefined : track(bar.rewindTrack - rewind)
    if (byRewind !== undefined && lostUnder(columns, bar)(byRewind) - fitting.lost <= STRAY_SHARE * chains) return byRewind
    if (fitting.shifts.length === 1) return fitting.shifts[0]

    const centred = centredShiftIn(analysis, bar)
    if (centred !== undefined && fitting.shifts.length > 0) {
        return fitting.shifts.reduce((nearest, shift) => Math.abs(shift - centred) < Math.abs(nearest - centred) ? shift : nearest)
    }
    return spannedShiftIn(holes, bar) ?? byRewind ?? track(0)
}

/**
 * The phase of the tracker grid within the image. The analysis usually
 * states it; where it does not, the holes themselves give it away,
 * since each sits close to the centre of its column.
 */
const gridOffsetOf = (holes: MusicHole[], separation: Pixels, stated?: number): Pixels => {
    if (stated !== undefined) return px(stated)

    return medianOf(holes.map(hole => px(hole.centroidColumn - hole.track * separation))) ?? px(0)
}

/** The head of a chain of holes, and the rows where the chain begins and ends. */
type Chain = { hole: MusicHole, attack: Pixels, release: Pixels }

/**
 * How much paper may lie between two holes of a track for them to make
 * one chain, where nothing else is said.
 *
 * The analysis lists every hole and says which ones the parser joined
 * into a note, over 1.37 average widths of a hole. That rule moves
 * with the punch: 2.5 mm on the oblong slots of most red rolls, 3.3 mm
 * on the round punches of the rest, where it joins the strokes of a
 * fast repetition; and the average is taken before torn paper is set
 * aside, so one ragged end can raise it sevenfold. The paper itself
 * does not move with the punch. Over the 457 analyses of SUPRA the
 * webs within a chain run out at 1.7 mm and the gaps between two
 * strokes begin at 2 mm, whichever punch cut them. So the holes are
 * chained here, over a length of paper.
 */
const BRIDGE = mm(1.7)

/**
 * The chains among the holes: those of a track no further apart than
 * the bridge make one. A speck lengthens a chain it lies in and makes
 * none of its own.
 */
const chainsAmong = (holes: MusicHole[], bridge: Pixels): Chain[] => {
    const open = new Map<number, Chain & { punched: boolean }>()
    return [...holes]
        .sort((a, b) => a.row - b.row)
        .flatMap(hole => {
            const attack = px(hole.row)
            const release = px(hole.row + hole.length)
            const last = open.get(hole.track)
            if (last && attack - last.release <= bridge) {
                last.release = px(Math.max(last.release, release))
                last.punched ||= !isSpeck(hole)
                return []
            }
            const chain = { hole, attack, release, punched: !isSpeck(hole) }
            open.set(hole.track, chain)
            return [chain]
        })
        .filter(chain => chain.punched)
        .sort((a, b) => a.attack - b.attack)
}

const punchDiameterOf = (holes: MusicHole[], dpi: number): Millimeters | undefined => {
    const circular = holes
        .filter(hole => hole.circularity > 0.95)
        .map(hole => mm(inMillimeters(px(hole.perimeter), dpi) / Math.PI))

    return circular.length > 0 ? mean(circular) : undefined
}

/**
 * How `readFromHoleAnalysis` reads an analysis: how its hole numbering
 * is shifted onto the tracker bar, which bar the roll was cut for, and
 * where its scan can be seen.
 * @category Sources
 */
export interface HoleAnalysisOptions {
    /**
     * Added to the scanning software's hole numbering to reach the
     * tracker bar. Left out, it is inferred by putting the rewind
     * perforation on the bar's rewind track, and where that cannot be
     * told, by keeping the chains on the bar.
     */
    trackShift?: Track

    /**
     * The bar the scanned roll was cut for. The scan is calibrated on
     * it and the holes keep its numbering, since a copy is read by the
     * bar it was cut for and by no other.
     */
    system?: TrackerBar

    /**
     * Where the scan the analysis was made from can be seen. An
     * analysis of one of Stanford's scans names it by DRUID, so this is
     * only needed for a scan hosted elsewhere.
     */
    scan?: string

    /**
     * How much paper may lie between two holes of a track for them to
     * make one chain. Left out, it is 1.7 mm, which lies between the
     * webs within a chain and the gaps of a repetition on either kind
     * of punch.
     */
    bridge?: Millimeters
}

/**
 * The image service Stanford keeps for a scan, and a crop of a
 * feature from it.
 */
const stanfordScan = (druid: string) => ({
    scan: `https://stacks.stanford.edu/image/iiif/${druid}%2F${druid}_0001/`,
    depictionOf: (column: Pixels, row: Pixels, width: Pixels, height: Pixels) =>
        `https://stacks.stanford.edu/image/iiif/${druid}/${druid}_0001/${column},${row},${width},${height}/128,/270/default.jpg`
})

/**
 * The edge tears the analysis found, one condition each. The parser
 * lists only those that reach deeper into the paper than a tenth of an
 * inch, and measures each by the box around it, so the tear runs across
 * the roll as far as the box is wide.
 */
const tearsIn = (
    tears: HoleAnalysis['tears'],
    dpi: number,
    depictionOf?: (column: Pixels, row: Pixels, width: Pixels, height: Pixels) => string
): Tear[] => {
    const onEdge = (edge: 'bass' | 'treble', listed: AnalysedBox[]) =>
        listed.map((tear): Tear => ({
            conditionType: 'torn',
            horizontal: {
                unit: 'mm',
                from: inMillimeters(px(tear.row), dpi),
                to: inMillimeters(px(tear.row + tear.length), dpi)
            },
            edge,
            depth: { value: inMillimeters(px(tear.width), dpi), unit: 'mm' },
            ...(depictionOf && { depiction: depictionOf(px(tear.column), px(tear.row), px(tear.width), px(tear.length)) })
        }))

    return [...onEdge('bass', tears.bass), ...onEdge('treble', tears.treble)]
        .sort((a, b) => a.horizontal.from - b.horizontal.from)
}

/**
 * The software behind an analysis and the day it was run: the
 * measurement the dimensions and the hole separation it gives rest on.
 */
const measurementOf = ({ software, date }: HoleAnalysis): Measurement | undefined => {
    const when = new Date(date ?? NaN)
    if (!software?.name || isNaN(when.getTime())) return undefined

    return {
        type: 'measurement',
        software: [{ name: software.name, ...(software.version && { version: software.version }) }],
        date: assignDate(new Date(when.getFullYear(), when.getMonth(), when.getDate()))
    }
}

/** The value held on the strength of the measurement, where the analysis names one, and plainly where it does not. */
const takenBy = (measurement: Measurement | undefined) => <O extends object>(value: O): ObjectAssumption<O> =>
    measurement
        ? { ...value, '@annotation': { id: v4(), belief: { type: 'belief', id: v4(), certainty: 'true', reasons: [measurement] } } }
        : value

/**
 * Reads an analysis of a scan as a copy of the roll: its chains of
 * holes in millimetres of paper on the bar it was cut for, its edge
 * tears, its dimensions and hole separation as the analysis measured
 * them, and how the scan relates to the bar. A position the bar does
 * not read is left out, as the bar would leave it.
 * @category Sources
 */
export function readFromHoleAnalysis(
    analysis: HoleAnalysis,
    { trackShift, system = welteT100, scan, bridge = BRIDGE }: HoleAnalysisOptions = {}
): RollCopy {
    const { holes, image, paper, trackerGrid } = analysis
    const stanford = analysis.druid ? stanfordScan(analysis.druid) : undefined
    const separation = px(trackerGrid.separation)
    const dpi = image.dpi
    const measured = takenBy(measurementOf(analysis))

    const shift = trackShift ?? calibrationShiftIn(analysis, system)

    const calibration: TrackCalibration = {
        unit: 'px',
        offset: gridOffsetOf(holes, separation, trackerGrid.offset),
        separation,
        shift
    }

    const punchDiameter = punchDiameterOf(holes, dpi)

    const chains = chainsAmong([...holes, ...punchedSetAside(analysis.setAside, calibration)], inPixels(bridge, dpi))

    const features = chains
        .flatMap(({ hole, attack, release }): HoleChain[] => {
            const position = track(hole.track + shift)
            if (!system.meaningOf(position)) return []

            return [{
                type: 'HoleChain',
                id: v4(),
                ...(stanford && {
                    depiction: stanford.depictionOf(px(hole.column), attack, px(hole.width), subtract(release, attack))
                }),
                vertical: {
                    from: position,
                    unit: 'track'
                },
                horizontal: {
                    unit: 'mm',
                    from: inMillimeters(attack, dpi),
                    to: inMillimeters(release, dpi)
                }
            }]
        })

    return {
        type: 'RollCopy',
        id: v4(),
        conditions: tearsIn(analysis.tears, dpi, stanford?.depictionOf),
        production: {
            system: systemOf(system),
            ...(punchDiameter !== undefined && {
                perforator: {
                    type: 'Perforator',
                    id: `perforator_${v4()}`,
                    condition: {
                        conditionType: 'setting',
                        punchDiameter: { value: punchDiameter, unit: 'mm' }
                    }
                }
            }),
            produced: features
        },
        modifications: [],
        ...((scan ?? stanford) && { scan: scan ?? stanford?.scan }),
        measurements: {
            dimensions: measured({
                width: inMillimeters(px(paper.width), dpi),
                height: inMillimeters(px(image.length), dpi),
                unit: 'mm' as const
            }),
            holeSeparation: measured({
                value: separation,
                unit: 'px' as const
            }),
            margins: {
                treble: px(paper.hardMarginTreble),
                bass: px(paper.hardMarginBass),
                unit: 'px'
            },
            ...(Number.isFinite(dpi) && {
                scanResolution: { value: pixelsPerInch(dpi), unit: 'px/in' }
            }),
            trackCalibration: calibration
        }
    }
}
