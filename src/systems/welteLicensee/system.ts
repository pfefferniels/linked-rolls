/**
 * The Welte-Mignon (Licensee), the American re-cut of the T-100 rolls, as
 * a reproducing system (`welteLicenseeSystem`). It is played by the
 * T-100's mechanism on the T-100's constants, since no Licensee
 * instrument has been fitted, and every curve it produces says so. It
 * needs the optional peer dependency welte-mignon-emulator.
 *
 * @module linked-rolls/welte-licensee
 */
import { CONSENSUS, REGULATED } from "welte-mignon-emulator/t100";
import { Half, Parameters } from "welte-mignon-emulator";
import { track } from "../../model/Quantity.js";
import { ReproducingSystem } from "../ReproducingSystem.js";
import { welteLicensee } from "./bar.js";
import {
    defaultWelteT100Options,
    instrumentNameOf,
    nuanceOf,
    performAs,
    type WelteT100Options
} from "../welteT100/system.js";

/**
 * The Licensee takes the options of the T-100, whose mechanism it
 * shares; see `WelteOptions`.
 * @category Systems and emulation
 */
export type WelteLicenseeOptions = WelteT100Options

/**
 * The instruments on offer, and neither is a Licensee instrument.
 *
 * The first is the T-100 consensus, fitted across the hand-drawn nuance
 * lines of six rolls played on Freiburg instruments. Nothing in it was
 * measured on a Licensee: no Licensee roll is known to carry a drawn line,
 * no Licensee instrument has been fitted, and the published prior art does
 * not agree with itself — the same 186 ms is a part stroke in midi2exp and
 * a whole stroke in pianolatron, a factor of 2.2.
 *
 * The second is the T-100 regulated instrument: the consensus with its
 * timings turned until Welte's Skalarolle passes. The copy of the
 * Skalarolle it was regulated to happens to be the Licensee's own test
 * roll, so its timings are what that roll asked of an instrument; but the
 * mechanism it was run on is the T-100's, its shapes are the Freiburg
 * consensus's, and no Licensee was ever measured against it.
 *
 * So a Licensee playback is a Freiburg reading of American paper, and the
 * union has one arm to keep that visible. Nothing should be published from it.
 * @category Systems and emulation
 */
export const instruments = {
    unfitted: { 'welte-t100-consensus': CONSENSUS, 'welte-t100-regulated': REGULATED }
}

/**
 * An instrument on offer for the Licensee by name: the T-100 consensus or
 * the T-100 regulated instrument, each named as unfitted.
 * @category Systems and emulation
 */
export type WelteLicenseeInstrumentName = { unfitted: 'welte-t100-consensus' | 'welte-t100-regulated' }

/**
 * The names of the instruments on offer for the Licensee.
 * @category Systems and emulation
 */
export const instrumentNames: readonly WelteLicenseeInstrumentName[] = [
    { unfitted: 'welte-t100-consensus' },
    { unfitted: 'welte-t100-regulated' }
]

/**
 * Welte's own spool is carried over with the constants. Phillips (p. 181) says
 * Licensee rolls "play at a range of paper speeds", so there is no one figure
 * to put here and the red geometry is a placeholder rather than a reading.
 * It is therefore never played as it stands where anything better is known:
 * a speed stated for the version's copies, as a Licensee label states its
 * tempo, sets where it starts, and failing that a re-cut runs at the speed of
 * the roll it was re-cut from times the length ratio, so that it sounds at
 * that roll's tempo (`spoolFor`). Either way only its geometry is used, and
 * that is better varied than trusted: it scales every conductance by k and
 * every time constant by 1/k, and touches nothing dimensionless.
 * @category Systems and emulation
 */
export const defaultWelteLicenseeOptions: WelteLicenseeOptions = {
    ...defaultWelteT100Options,
    nuance: nuanceOf(CONSENSUS),

    /**
     * Two positions lower than the T-100's 54: the Licensee drops the two
     * motor tracks, so the note block and the treble valves sit two places in
     * (Hagmann p. 40 f., Phillips p. 123).
     */
    division: track(52)
}

/** Never the bare name of a T-100 instrument: a curve from here has to say what it ran on. */
const licenseeInstrument = (nuance: Record<Half, Parameters>): string => {
    const name = instrumentNameOf(nuance)
    return name === 'consensus' || name === 'regulated'
        ? `Welte-Mignon (Licensee), unfitted — Welte-Mignon T-100 ${name}`
        : 'Welte-Mignon (Licensee), custom'
}

/**
 * Welte-Mignon (Licensee), the American re-cut. It keeps the T-100's
 * lock-and-cancel coding on 98 tracks — which is what separates it from the
 * green, the coding rule rather than the track count (Phillips, Table 4.3) —
 * so it reads the same commands and is played by the same mechanism.
 *
 * What it does not have is an instrument of its own. The constants are the
 * T-100's, the spool is the T-100's, and neither has ever been checked against
 * a Licensee. `instruments` therefore offers only an `unfitted` arm, and every
 * curve produced here names itself as such. The spool sets no tempo of its
 * own: a version runs at the speed stated for its copies, or at that of the
 * roll it was re-cut from times the length ratio.
 * @category Systems and emulation
 */
export const welteLicenseeSystem: ReproducingSystem<WelteLicenseeOptions> = {
    name: 'Welte-Mignon (Licensee)',
    trackerBar: welteLicensee,
    defaultOptions: defaultWelteLicenseeOptions,
    perform: performAs(licenseeInstrument, false)
}
