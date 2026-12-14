import { describe, expect, it } from 'vitest'
import { DynamicsCurve, NegotiatedEvent, Performance } from '../src/systems/ReproducingSystem'
import { welteLicensee } from '../src/systems/welteLicensee/bar'
import {
    defaultWelteLicenseeOptions,
    instrumentNames,
    welteLicenseeSystem
} from '../src/systems/welteLicensee/system'
import { defaultWelteT100Options, instruments, nuanceOf, welteT100System } from '../src/systems/welteT100/system'
import { metersPerMinute, mm, track } from '../src/model/Quantity'
import { mezzoforteTravel } from 'welte-mignon-emulator'

let nextId = 0
const at = (fromMm: number, toMm: number, trackNumber: number) => ({
    id: `symbol-${nextId++}`,
    horizontal: { from: mm(fromMm), to: mm(toMm) },
    vertical: { from: track(trackNumber), to: track(trackNumber) }
})

const expression = (type: string, fromMm: number, lengthMm: number, trackNumber: number): NegotiatedEvent => ({
    type: 'expression',
    expressionType: type,
    scope: trackNumber <= 8 ? 'bass' : 'treble',
    ...at(fromMm, fromMm + lengthMm, trackNumber)
})

/** A crescendo held on both halves, long enough for the bellows to travel. */
const events: readonly NegotiatedEvent[] = [
    expression('SlowCrescendoOn', 100, 5, 4),
    expression('SlowCrescendoOff', 800, 5, 3),
    expression('SlowCrescendoOn', 100, 5, 95),
    expression('SlowCrescendoOff', 800, 5, 96)
]

const perform = (): Performance =>
    welteLicenseeSystem.perform(events, defaultWelteLicenseeOptions, {})

const dynamics = (name: string): DynamicsCurve =>
    perform().curves.find(curve => curve.kind === 'dynamics' && curve.name === name) as DynamicsCurve

describe('the Licensee system', () => {
    it('reads the T-100 vocabulary off its own bar', () => {
        expect(welteLicenseeSystem.trackerBar).toBe(welteLicensee)
        expect(welteLicensee.meaningOf(track(95))).toEqual({
            type: 'expression',
            expressionType: 'SlowCrescendoOn',
            scope: 'treble'
        })
    })

    it('divides the keyboard two tracks lower than the T-100, the motor tracks being absent', () => {
        expect(defaultWelteLicenseeOptions.division).toBe(track(52))
        expect(defaultWelteT100Options.division).toBe(track(54))
    })

    it('offers two instruments, and both are unfitted', () => {
        expect(instrumentNames).toEqual([
            { unfitted: 'welte-t100-consensus' },
            { unfitted: 'welte-t100-regulated' }
        ])
    })

    it('says on every curve that it is running on T-100 constants', () => {
        for (const half of ['bass', 'treble']) {
            expect(dynamics(half).instrument).toBe(
                'Welte-Mignon (Licensee), unfitted — Welte-Mignon T-100 consensus'
            )
        }
    })

    it('never passes off a Licensee playback as a T-100 one', () => {
        const red = welteT100System.perform(events, defaultWelteT100Options, {})
        const redCurve = red.curves.find(curve => curve.kind === 'dynamics') as DynamicsCurve
        expect(redCurve.instrument).toBe('Welte-Mignon T-100, consensus')
        expect(dynamics('bass').instrument).not.toBe(redCurve.instrument)
    })

    it('plays the same mechanism, so the same code moves the bellows the same way', () => {
        const licensee = dynamics('bass').travel
        const red = (welteT100System
            .perform(events, defaultWelteT100Options, {})
            .curves.find(curve => curve.kind === 'dynamics' && curve.name === 'bass') as DynamicsCurve).travel
        expect(licensee.length).toBe(red.length)
        expect(licensee.at(-1)).toBeCloseTo(red.at(-1)!, 10)
    })
})

/**
 * Welte's Skalarolle T 100, as the Licensee test roll lays out its
 * control 3 (the sheet's test 4): mezzoforte and crescendo set, the pin
 * to touch the hook when c3 sounds; the crescendo cancelled, the bellows
 * to be back at rest when C sounds. Positions are the treble's, in mm
 * from the roll's first hole, moved to start near the beginning of the
 * paper, and the roll runs at its own speed test, 2239.9 mm a minute.
 */
describe('the Skalarolle\'s slow crescendo, played by the Licensee', () => {
    const from = 3050
    const control = (type: string, at: number, length: number, trackNumber: number) =>
        expression(type, at - from, length, trackNumber)
    const holes = [
        control('MezzoforteOn', 3072.2, 6.1, 97),
        control('SlowCrescendoOn', 3079.9, 9.6, 95),
        control('SlowCrescendoOff', 3250.5, 8.0, 96),
        control('MezzoforteOff', 3355.8, 7.0, 98)
    ]
    const c3 = 3173.8 - from
    const C = 3356.9 - from

    const timing = (instrument: 'consensus' | 'regulated') => {
        const nuance = nuanceOf(instruments[instrument])
        const curve = welteLicenseeSystem
            .perform(holes, { ...defaultWelteLicenseeOptions, nuance }, { paperSpeed: metersPerMinute(2.2399) })
            .curves.find(curve => curve.kind === 'dynamics' && curve.name === 'treble') as DynamicsCurve
        const secondsAt = (place: number) => curve.seconds[curve.place.findIndex(at => at >= place)]
        const hook = mezzoforteTravel(nuance.treble) + 0.03
        const touch = curve.travel.findIndex(level => level >= hook - 0.005)
        const cancelled = curve.place.findIndex(at => at >= 3250.5 - from)
        const rest = curve.travel.findIndex((level, index) => index > cancelled && level <= 0.005)
        return {
            instrument: curve.instrument,
            touch: curve.seconds[touch] - secondsAt(c3),
            rest: curve.seconds[rest] - secondsAt(C)
        }
    }

    it('is met by the regulated instrument, to a few hundredths of a second', () => {
        const regulated = timing('regulated')
        expect(regulated.instrument).toBe('Welte-Mignon (Licensee), unfitted — Welte-Mignon T-100 regulated')
        expect(Math.abs(regulated.touch)).toBeLessThan(0.03)
        expect(Math.abs(regulated.rest)).toBeLessThan(0.03)
    })

    it('is missed by the consensus, which reaches the hook three quarters of a second late', () => {
        const consensus = timing('consensus')
        expect(consensus.touch).toBeGreaterThan(0.7)
        expect(consensus.rest).toBeLessThan(-0.15)
    })
})
