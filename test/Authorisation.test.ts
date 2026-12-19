import { describe, expect, it } from 'vitest'
import { produce } from 'immer'
import jsonld from 'jsonld'
import context from '../src/spec/context.json'
import welteT100Context from '../src/spec/welte-t100.context.json'
import { Agent } from '../src/model/Agent'
import { Edition } from '../src/model/Edition'
import { HoleChain, Patch } from '../src/model/Feature'
import { chainsAsRead, closingPatchesOf, featuresOf, isAuthorised, Modification, openSpanOf, RollCopy } from '../src/model/RollCopy'
import { Certainty, ObjectAssumption } from '../src/model/Assumption'
import { mm, track } from '../src/model/Quantity'
import { placeOf, snapshotOf, spanAsRead } from '../src/analysis/text'
import { insertedBy } from '../src/model/Version'
import { createVersion, moveFeatures, stateAuthorisation } from '../src/ops'
import { asJsonLd } from '../src/io/asJsonLd'
import { importJsonLd } from '../src/io/importJsonLd'
import { copy, editionOf, hole, note, version } from './editionFixture'

/**
 * Manual interventions on a sold copy may be the manufacturer's
 * correction or an owner's, and only those the manufacturer authorised
 * belong to the text the copy carries. A patch an authorised act glued
 * on closes what it covers, and the text follows it: a note it shortens
 * is shortened in the version.
 */

const welte: Agent = { name: 'M. Welte & Söhne' }

const held = (certainty: Certainty): ObjectAssumption<Agent> => ({
    ...welte,
    '@annotation': { id: `belief-${certainty}`, belief: { type: 'belief', id: `b-${certainty}`, certainty, reasons: [] } }
})

const patch = (id: string, from: number, to: number, lowest: number, highest = lowest): Patch => ({
    type: 'Patch',
    id,
    material: 'tape',
    horizontal: { unit: 'mm', from: mm(from), to: mm(to) },
    vertical: { unit: 'track', from: track(lowest), to: track(highest) }
})

const taped = (authorisedBy?: ObjectAssumption<Agent>, ...added: Patch[]): Modification =>
    ({ type: 'Attachment', purpose: 'technical-improvement', added, ...(authorisedBy && { authorisedBy }) })

const punchedLater = (authorisedBy?: ObjectAssumption<Agent>, ...produced: HoleChain[]): Modification =>
    ({ type: 'Alteration', purpose: 'technical-improvement', produced, ...(authorisedBy && { authorisedBy }) })

/** A copy with a note from 100 to 140 mm, and the acts given. */
const copyWith = (...modifications: Modification[]): RollCopy =>
    ({ ...copy('first', [hole('long', 100, 140, 47)]), modifications })

const editionWith = (...modifications: Modification[]): Edition => editionOf(
    [copyWith(...modifications)],
    [version('A', [{ type: 'edit', id: 'edit-a', insert: [note('note', 60, 'long')] }])]
)

const chain = hole('long', 100, 140, 47)

describe('Whether an act is authorised', () => {
    it('is not, where nothing is stated', () => {
        expect(isAuthorised(taped())).toBe(false)
    })

    it('is, where it is stated plainly or held likely', () => {
        expect(isAuthorised(taped(welte))).toBe(true)
        expect(isAuthorised(taped(held('likely')))).toBe(true)
    })

    it('is not, where it is held no more than possible', () => {
        expect(isAuthorised(taped(held('possible')))).toBe(false)
        expect(isAuthorised(taped(held('false')))).toBe(false)
    })
})

describe('What a patch leaves open of a chain', () => {
    it('shortens a chain from the end it covers', () => {
        expect(openSpanOf(chain, [patch('tape', 130, 150, 47)])).toEqual({ unit: 'mm', from: 100, to: 130 })
    })

    it('makes a chain begin later where it covers the beginning', () => {
        expect(openSpanOf(chain, [patch('tape', 90, 110, 47)])).toEqual({ unit: 'mm', from: 110, to: 140 })
    })

    it('closes a chain it covers entirely', () => {
        expect(openSpanOf(chain, [patch('tape', 95, 145, 47)])).toBeUndefined()
    })

    it('reads a chain up to a patch within it', () => {
        expect(openSpanOf(chain, [patch('tape', 115, 120, 47)])).toEqual({ unit: 'mm', from: 100, to: 115 })
    })

    it('closes nothing on a track it does not lie across', () => {
        expect(openSpanOf(chain, [patch('tape', 95, 145, 48, 50)])).toBe(chain.horizontal)
    })

    it('lies across tracks whichever order its span states them in', () => {
        expect(openSpanOf(chain, [patch('label', 95, 145, 57, 39)])).toBeUndefined()
    })

    it('closes nothing of a chain wider than itself', () => {
        const wide: HoleChain = { ...chain, vertical: { unit: 'track', from: track(46), to: track(47) } }
        expect(openSpanOf(wide, [patch('tape', 95, 145, 47)])).toBe(wide.horizontal)
    })
})

describe('The chains read on a copy', () => {
    it('leave a patch out of account that no authorised act glued on', () => {
        expect(chainsAsRead(copyWith(taped(undefined, patch('tape', 130, 150, 47))))).toEqual([chain])
    })

    it('follow a patch an authorised act glued on', () => {
        expect(chainsAsRead(copyWith(taped(welte, patch('tape', 130, 150, 47)))))
            .toEqual([{ ...chain, horizontal: { unit: 'mm', from: 100, to: 130 } }])
    })

    it('leave out a chain an authorised patch closes', () => {
        expect(chainsAsRead(copyWith(taped(welte, patch('tape', 90, 150, 47))))).toEqual([])
    })

    it('leave out a hole punched by an act not authorised', () => {
        const later = hole('later', 200, 205, 50)
        expect(chainsAsRead(copyWith(punchedLater(undefined, later)))).toEqual([chain])
    })

    it('read a hole punched by an authorised act', () => {
        const later = hole('later', 200, 205, 50)
        expect(chainsAsRead(copyWith(punchedLater(welte, later)))).toEqual([chain, later])
    })

    it('leave a patch an authorised act took off again out of account', () => {
        const removal: Modification = { type: 'Removal', removed: ['tape'], authorisedBy: welte }
        const copied = copyWith(taped(welte, patch('tape', 130, 150, 47)), removal)
        expect(closingPatchesOf(copied)).toEqual([])
        expect(chainsAsRead(copied)).toEqual([chain])
    })
})

describe('The text of a version', () => {
    it('is shortened where an authorised patch shortens the chain carrying a note', () => {
        const edition = editionWith(taped(welte, patch('tape', 130, 150, 47)))
        const [symbol] = snapshotOf(edition, 'A')
        expect(placeOf(edition, symbol)).toEqual({ unit: 'mm', from: 100, to: 130 })
    })

    it('is left as punched where the patch is not authorised', () => {
        const edition = editionWith(taped(held('possible'), patch('tape', 130, 150, 47)))
        const [symbol] = snapshotOf(edition, 'A')
        expect(placeOf(edition, symbol)).toEqual({ unit: 'mm', from: 100, to: 140 })
    })

    it('gives a note no place where an authorised patch closes every carrier', () => {
        const edition = editionWith(taped(welte, patch('tape', 90, 150, 47)))
        const [symbol] = snapshotOf(edition, 'A')
        expect(placeOf(edition, symbol)).toBeUndefined()
    })

    it('leaves the feature itself where it lies on the paper', () => {
        const edition = editionWith(taped(welte, patch('tape', 130, 150, 47)))
        const [long] = featuresOf(edition.copies[0])
        expect(long.horizontal).toEqual({ unit: 'mm', from: 100, to: 140 })
        expect(spanAsRead(edition, long)).toEqual({ unit: 'mm', from: 100, to: 130 })
    })

    it('of a copy put into the edition reads what an authorised patch leaves open', () => {
        const stray = hole('stray', 300, 304, 49)
        const given: RollCopy = {
            ...copy('second', [hole('kept', 100, 140, 47), stray]),
            modifications: [taped(welte, patch('tape', 295, 310, 49))]
        }
        const edition = produce(editionOf([], []), createVersion(given))
        const carried = insertedBy(edition.versions[0]).flatMap(symbol => symbol.carriers.map(carrier => carrier.id))
        expect(carried).toEqual(['kept'])
    })
})

describe('Stating the authorisation of an act', () => {
    it('names the act by a feature it brought about', () => {
        const edition = produce(editionWith(taped(undefined, patch('tape', 130, 150, 47))), stateAuthorisation('first', 'tape', welte))
        expect(edition.copies[0].modifications[0].authorisedBy).toEqual(welte)
    })

    it('takes the statement back where no one is given', () => {
        const edition = produce(editionWith(taped(welte, patch('tape', 130, 150, 47))), stateAuthorisation('first', 'tape'))
        expect(edition.copies[0].modifications[0]).not.toHaveProperty('authorisedBy')
    })

    it('names no act by a feature of the punching', () => {
        const before = editionWith(taped(undefined, patch('tape', 130, 150, 47)))
        expect(produce(before, stateAuthorisation('first', 'long', welte))).toEqual(before)
    })

    it('is exported and read back', async () => {
        const edition = { ...editionWith(taped(held('likely'), patch('tape', 130, 150, 47))), base: 'https://example.org/edition/' }
        const exported = JSON.parse(JSON.stringify(asJsonLd(edition)))
        expect(importJsonLd(exported).copies[0].modifications[0].authorisedBy).toMatchObject({ name: 'M. Welte & Söhne' })

        const contexts: Record<string, unknown> = {
            'https://w3id.org/reo/context.jsonld': context,
            'https://w3id.org/reo/welte-t100/context.jsonld': welteT100Context
        }
        const quads = await jsonld.toRDF(exported, {
            format: 'application/n-quads',
            documentLoader: async (url: string) => ({ contextUrl: undefined, documentUrl: url, document: contexts[url] })
        }) as unknown as string
        expect(quads).toContain('<https://w3id.org/reo/authorisedBy>')
    })
})

describe('Moving features to another act', () => {
    const date = (id: string) => hole(id, 10, 12, 50)

    it('puts them into an act of their own for the purpose given', () => {
        const edition = produce(editionWith(punchedLater(undefined, date('a'), date('b'))), moveFeatures('first', ['b'], { purpose: 'repair' }))
        const acts = edition.copies[0].modifications
        expect(acts).toHaveLength(2)
        expect(acts[1]).toMatchObject({ type: 'Alteration', purpose: 'repair', produced: [date('b')] })
    })

    it('puts them beside another feature, and lets an act left empty go', () => {
        const start = editionWith(punchedLater(undefined, date('a')), punchedLater(welte, date('b')))
        const edition = produce(start, moveFeatures('first', ['a'], { beside: 'b' }))
        expect(edition.copies[0].modifications).toEqual([punchedLater(welte, date('b'), date('a'))])
    })

    it('puts a patch into an attachment and anything else beside the feature named', () => {
        const start = editionWith(punchedLater(undefined, date('a')), taped(undefined, patch('tape', 1, 2, 3)))
        const edition = produce(start, moveFeatures('first', ['a', 'tape'], { beside: 'long' }))
        const [punched] = [edition.copies[0].production?.produced ?? []]
        expect(punched.map(feature => feature.id)).toEqual(['long', 'a'])
        expect(edition.copies[0].modifications).toHaveLength(1)
        expect(edition.copies[0].modifications[0]).toMatchObject({ type: 'Attachment', added: [{ id: 'tape' }] })
    })

    it('keeps them in the act a feature among them stood in', () => {
        const start = editionWith(punchedLater(welte, date('a'), date('b')))
        const edition = produce(start, moveFeatures('first', ['a', 'b'], { beside: 'a' }))
        expect(edition.copies[0].modifications).toEqual([punchedLater(welte, date('a'), date('b'))])
    })

    it('puts them into the punching', () => {
        const edition = produce(editionWith(punchedLater(undefined, date('a'))), moveFeatures('first', ['a'], { punched: true }))
        expect(edition.copies[0].modifications).toEqual([])
        expect(edition.copies[0].production?.produced?.map(feature => feature.id)).toEqual(['long', 'a'])
    })
})
