/**
 * The Welte-Mignon T-100, the red Welte, as a reproducing system: the
 * system that plays a version (`welteT100System`), the options it takes,
 * and the instruments its emulator was fitted as. It needs the optional
 * peer dependency welte-mignon-emulator.
 *
 * @module linked-rolls/welte-t100
 */
import {
    DEFAULT_PUNCH_MM,
    TRACKER_BORE_MM,
    WELTE_SPOOL,
    Half,
    Parameters,
} from "welte-mignon-emulator";
import {
    aperturePorts,
    CONSENSUS,
    pneumaticModel,
    PRESETS,
    REGULATED,
    runPedals,
    Action,
    Control,
    Instrument,
    Punch,
    RegulatedInstrument,
    RollNumber,
} from "welte-mignon-emulator/t100";
import { Expression } from "../../model/Symbol.js";
import { welteT100, WelteT100ExpressionType } from "./bar.js";
import { NegotiatedEvent, Performance, ReproducingSystem, RollProperties } from "../ReproducingSystem.js";
import { mm, track } from "../../model/Quantity.js";
import { defaultVelocityMap } from "../velocity.js";
import { pedalPresets, performWelte, sameParameters, type WelteOptions } from "../welte.js";

export type { VelocityMap } from "../velocity.js";
export { pedalPresetOf, pedalPresets, secondsAt, type PedalPreset, type WelteOptions } from "../welte.js";

/**
 * An instrument the T-100 emulator was fitted as: its nuancing constants
 * for each half of the keyboard, and what they were fitted to and how
 * well.
 * @category Systems and emulation
 */
export type { Instrument } from "welte-mignon-emulator/t100";

/**
 * The instrument a T-100 would have been had it been regulated as Welte's
 * Skalarolle T 100 asks: the consensus's nuancing constants, with the ones
 * the technician's screws and bores set turned until the roll's controls
 * pass. Its `regulation` says which roll that was and how each requirement
 * is met, where a fitted instrument's provenance says what it was fitted to.
 * @category Systems and emulation
 */
export type { RegulatedInstrument } from "welte-mignon-emulator/t100";

/**
 * An instrument the T-100 emulator offers, by name: the consensus, the
 * consensus regulated to Welte's Skalarolle, or the setting that drew
 * one roll's nuance lines, by the roll's Welte number.
 * @category Systems and emulation
 */
export type InstrumentName = 'consensus' | 'regulated' | RollNumber

/**
 * The instruments the emulator offers. Seven were fitted: the consensus
 * over the six rolls with drawn nuance lines, and the setting that drew
 * each of them, named by the roll's Welte number; the provenance beside
 * each says what it was fitted to and how well. The eighth was not: the
 * regulated instrument keeps the consensus's shapes and takes the timings
 * of Welte's Skalarolle, so it says what Welte's regulation asked of an
 * instrument rather than what one did.
 * @category Systems and emulation
 */
export const instruments: Readonly<Record<InstrumentName, Instrument | RegulatedInstrument>> =
    { consensus: CONSENSUS, regulated: REGULATED, ...PRESETS }

/**
 * The instruments by name, the consensus first and the regulated one after it.
 * @category Systems and emulation
 */
export const instrumentNames: readonly InstrumentName[] =
    ['consensus', 'regulated', ...Object.keys(PRESETS) as RollNumber[]]

/**
 * The nuancing constants of an instrument, one set for each half of the keyboard.
 * @category Systems and emulation
 */
export const nuanceOf = (instrument: Pick<Instrument, 'bass' | 'treble'>): Record<Half, Parameters> =>
    ({ bass: instrument.bass, treble: instrument.treble })

/**
 * The instrument a pair of nuancing constants belongs to, if it is one.
 * @category Systems and emulation
 */
export const instrumentNameOf = (nuance: Record<Half, Parameters>): InstrumentName | undefined =>
    instrumentNames.find(name =>
        sameParameters(instruments[name].bass, nuance.bass) && sameParameters(instruments[name].treble, nuance.treble))

/**
 * The T-100 takes the options every Welte system does; see `WelteOptions`.
 * @category Systems and emulation
 */
export type WelteT100Options = WelteOptions

/**
 * The options the T-100 plays a version with unless others are given:
 * Welte's spool, the consensus instrument, the damping pedals as a
 * continuous controller, and the keyboard divided at track 54.
 * @category Systems and emulation
 */
export const defaultWelteT100Options: WelteT100Options = {
    spool: WELTE_SPOOL,
    nuance: nuanceOf(instruments.consensus),
    pedals: pedalPresets.damping,
    velocity: defaultVelocityMap,
    pedalMode: 'continuous',
    trackerBore: mm(TRACKER_BORE_MM),
    punchDiameter: mm(DEFAULT_PUNCH_MM),
    division: track(54)
}

/** What each expression code operates, in the emulator's terms. */
const CODES: Record<WelteT100ExpressionType, readonly [Control, Action]> = {
    MezzoforteOn: ['mezzoforte', 'on'],
    MezzoforteOff: ['mezzoforte', 'off'],
    SlowCrescendoOn: ['crescendo', 'on'],
    SlowCrescendoOff: ['crescendo', 'off'],
    ForzandoOn: ['sforzando', 'on'],
    ForzandoOff: ['sforzando', 'off'],
    SustainPedalOn: ['sustainPedal', 'on'],
    SustainPedalOff: ['sustainPedal', 'off'],
    SoftPedalOn: ['hammerRail', 'on'],
    SoftPedalOff: ['hammerRail', 'off'],
    MotorOn: ['windResistance', 'on'],
    MotorOff: ['windResistance', 'off'],
    Rewind: ['rewind', 'on'],
    ElectricCutOff: ['electricCutoff', 'on']
}

const isWelteT100ExpressionType = (type: string): type is WelteT100ExpressionType =>
    Object.hasOwn(CODES, type)

/** The punch a T-100 expression is read as: its control, latched on or off. */
const punchOf = (event: NegotiatedEvent & Expression, rows: { rowOn: number, rowOff: number }): Punch | undefined => {
    if (!isWelteT100ExpressionType(event.expressionType)) return undefined
    const [control, action]: readonly [Control, Action] = CODES[event.expressionType]
    return { half: event.scope, control, action, ...rows }
}

/**
 * The mechanism, given a way of naming the instrument on the curves it
 * produces and whether the spool it is given is that instrument's own. The
 * Licensee reads the same commands and is played by the same valves, so it
 * shares this; what it may not share is the name, since a Licensee playback
 * runs on constants fitted to Freiburg instruments and the curve has to say
 * so, nor the spool, which is the red one it carries over.
 * @internal
 */
export const performAs = (instrumentOf: (nuance: Record<Half, Parameters>) => string, ownSpool = true) => (
    events: readonly NegotiatedEvent[],
    options: WelteT100Options,
    roll: RollProperties
): Performance => {
    const { events: performed, curves } = performWelte(events, options, roll, {
        punchOf,
        portsOf: aperturePorts,
        model: pneumaticModel,
        runPedals,
        ownSpool,
        instrument: instrumentOf(options.nuance)
    })
    return { events: performed, curves }
}

/**
 * The red Welte, as welte-mignon-emulator models it: the take-up spool sets
 * the time axis, the Nuancierbälge fill through their conduits and are
 * arrested by the Mezzoforte pin, and the two pedals travel rather than
 * switch. The constants are the consensus fitted across the hand-drawn
 * nuance lines of six rolls, with the terms that describe the drawing
 * apparatus switched off; `instruments` offers each roll's own setting.
 * @category Systems and emulation
 */
export const welteT100System: ReproducingSystem<WelteT100Options> = {
    name: 'Welte-Mignon T100',
    trackerBar: welteT100,
    defaultOptions: defaultWelteT100Options,
    perform: performAs(nuance => `Welte-Mignon T-100, ${instrumentNameOf(nuance) ?? 'custom'}`)
}
