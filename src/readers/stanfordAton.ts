import { AtonParser } from "./AtonParser.js";
import { RollCopy } from "../model/RollCopy.js";
import { AnalysedBox, HoleAnalysis, HoleAnalysisOptions, MusicHole, readFromHoleAnalysis, SetAsideHole } from "./holeAnalysis.js";

/** A hole record as the Stanford analysis files spell it. */
interface AtonHole {
    TRACKER_HOLE: string
    CENTROID_ROW: string
    CENTROID_COL: string
    ORIGIN_ROW: string
    WIDTH_ROW: string
    ORIGIN_COL: string
    WIDTH_COL: string
    AREA: string
    CIRCULARITY: string
    PERIMETER: string
    NOTE_ATTACK?: string
    OFF_TIME?: string
    /** Why the parser set a hole aside; only its bad holes say. */
    REASON?: string
}

/** A tear record, as the analysis lists the edge tears on either side. */
interface AtonTear {
    ORIGIN_ROW: string
    ORIGIN_COL: string
    WIDTH_ROW: string
    WIDTH_COL: string
    AREA: string
}

/** Values in these files carry their unit as a suffix, e.g. "37.7646px". */
const readPx = (value: string | undefined): number => parseFloat(value ?? '')

/** The parser writes one record as an object and several as an array. */
const listOf = <T,>(value: T | T[] | undefined): T[] =>
    value === undefined ? [] : Array.isArray(value) ? value : [value]

const boxOf = (record: AtonHole | AtonTear): AnalysedBox => ({
    row: readPx(record.ORIGIN_ROW),
    column: readPx(record.ORIGIN_COL),
    length: readPx(record.WIDTH_ROW),
    width: readPx(record.WIDTH_COL),
    area: readPx(record.AREA)
})

/**
 * A hole as the analysis gives it. A hole heads a note where the file
 * gives it an attack; one without an off time ends nowhere that can be
 * told.
 */
const holeOf = (hole: AtonHole): SetAsideHole => ({
    ...boxOf(hole),
    centroidRow: readPx(hole.CENTROID_ROW),
    centroidColumn: readPx(hole.CENTROID_COL),
    perimeter: readPx(hole.PERIMETER),
    circularity: parseFloat(hole.CIRCULARITY),
    ...(hole.NOTE_ATTACK !== undefined && { noteOff: hole.OFF_TIME === undefined ? NaN : readPx(hole.OFF_TIME) }),
    ...(hole.REASON !== undefined && { reason: hole.REASON })
})

const musicHoleOf = (hole: AtonHole): MusicHole => ({ ...holeOf(hole), track: +hole.TRACKER_HOLE })

/**
 * The description of the roll in a parsed analysis. A file that never
 * closes it, as bb988jx6754 of Stanford's archive ends on `@END:` for
 * `@@END:`, is left by the parser standing inside it, and is read all
 * the same. Anything without holes is not an analysis, and is refused
 * by name rather than by whatever reading it would have tripped first.
 */
const rollinfoOf = (parsed: any): any => {
    const rollinfo = parsed?.ROLLINFO ?? parsed
    if (!rollinfo?.HOLES?.HOLE) {
        throw new Error('This is not a roll analysis: it describes no roll with holes (ROLLINFO, HOLES)')
    }
    return rollinfo
}

/** The date a file gives, in ISO 8601, where it gives one that can be read. */
const isoDateOf = (value: string | undefined): string | undefined => {
    const date = new Date(value ?? NaN)
    return isNaN(date.getTime()) ? undefined : date.toISOString()
}

/**
 * The analysis in a file of Stanford's SUPRA collection, in the ATON
 * format roll-image-parser wrote before it wrote JSON. A number the
 * file leaves out, or that cannot be read, is NaN.
 * @category Sources
 */
export function holeAnalysisOfAton(atonString: string): HoleAnalysis {
    const rollinfo = rollinfoOf(new AtonParser().parse(atonString))
    const date = isoDateOf(rollinfo.ANALYSIS_DATE)
    const threshold = parseFloat(rollinfo.THRESHOLD)

    return {
        ...(rollinfo.HOLE_SOFTWARE && {
            software: { name: rollinfo.HOLE_SOFTWARE, ...(rollinfo.SOFTWARE_DATE && { version: rollinfo.SOFTWARE_DATE }) }
        }),
        ...(date && { date }),
        ...(rollinfo.DRUID && { druid: rollinfo.DRUID }),
        ...(rollinfo.ROLL_TYPE && { rollType: rollinfo.ROLL_TYPE }),
        ...(Number.isFinite(threshold) && { threshold }),
        ...(rollinfo.CHANNEL_MD5 && { greenMD5: rollinfo.CHANNEL_MD5 }),
        image: {
            width: readPx(rollinfo.IMAGE_WIDTH),
            length: readPx(rollinfo.IMAGE_LENGTH),
            dpi: parseFloat(rollinfo.LENGTH_DPI)
        },
        paper: {
            width: readPx(rollinfo.ROLL_WIDTH),
            hardMarginBass: readPx(rollinfo.HARD_MARGIN_BASS),
            hardMarginTreble: readPx(rollinfo.HARD_MARGIN_TREBLE)
        },
        trackerGrid: {
            separation: readPx(rollinfo.HOLE_SEPARATION),
            ...(rollinfo.HOLE_OFFSET !== undefined && { offset: readPx(rollinfo.HOLE_OFFSET) })
        },
        holes: listOf<AtonHole>(rollinfo.HOLES.HOLE).map(musicHoleOf),
        setAside: listOf<AtonHole>(rollinfo.BADHOLES?.HOLE).map(holeOf),
        tears: {
            bass: listOf<AtonTear>(rollinfo.TEARS?.BASS_TEARS?.TEAR).map(boxOf),
            treble: listOf<AtonTear>(rollinfo.TEARS?.TREBLE_TEARS?.TEAR).map(boxOf)
        }
    }
}

/**
 * How `readFromStanfordAton` reads an analysis file.
 * @category Sources
 */
export type StanfordAtonOptions = HoleAnalysisOptions

/**
 * Reads a hole analysis of a scan, in the ATON format of Stanford's
 * SUPRA collection, as a copy of the roll: `readFromHoleAnalysis` of
 * `holeAnalysisOfAton`.
 * @category Sources
 */
export function readFromStanfordAton(atonString: string, options: StanfordAtonOptions = {}): RollCopy {
    return readFromHoleAnalysis(holeAnalysisOfAton(atonString), options)
}
