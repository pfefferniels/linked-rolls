/** What a version shows, and where along the roll its symbols lie. */
import { Edition } from "../model/Edition.js";
import { FeatureOrPatch, HorizontalSpan, isPlaced, NestedFeature } from "../model/Feature.js";
import { AnySymbol } from "../model/Symbol.js";
import { closingPatchesOf, featuresOf, openSpanOf } from "../model/RollCopy.js";
import { deletedBy, insertedBy } from "../model/Version.js";
import { idsOf } from "../model/Assumption.js";
import { Millimeters } from "../model/Quantity.js";
import { medianOf } from "../collation/statistics.js";
import { featuresIn } from "../lookup/lookup.js";
import { perState } from "../lookup/perState.js";
import { lineageOf } from "./stemma.js";

/**
 * The features carrying the symbol, on whichever copy they sit, those a
 * patch bears included. A carrier the edition holds no feature for is
 * left out.
 * @category Lookups
 */
export const carriersOf = (edition: Pick<Edition, 'copies'>, symbol: AnySymbol): Readonly<NestedFeature>[] =>
    featuresIn(edition, idsOf(symbol.carriers))

/**
 * The carriers that state a place of their own, which a feature on a patch does not.
 * @category Lookups
 */
export const placedCarriersOf = (edition: Pick<Edition, 'copies'>, symbol: AnySymbol): Readonly<FeatureOrPatch>[] =>
    carriersOf(edition, symbol).filter(isPlaced)

/**
 * The spans the closing patches of each copy leave open of the chains
 * they lie across, by the chain's id, nothing standing for a chain they
 * close entirely. A chain no closing patch touches is not among them.
 */
const spansAsReadIn = perState((edition: Pick<Edition, 'copies'>) => {
    const spans = new Map<string, HorizontalSpan | undefined>()
    for (const copy of edition.copies) {
        const patches = closingPatchesOf(copy)
        if (patches.length === 0) continue
        for (const feature of featuresOf(copy)) {
            if (feature.type !== 'HoleChain') continue
            const open = openSpanOf(feature, patches)
            if (open !== feature.horizontal) spans.set(feature.id, open)
        }
    }
    return spans as ReadonlyMap<string, HorizontalSpan | undefined>
})

/**
 * The span along the roll the bar reads of the feature, as the
 * authorised acts on its copy left it: the span of a chain of holes that
 * the patches glued on by them leave open, or nothing where they close
 * all of it. Any other feature, and a chain no such patch lies across,
 * is read where it lies. Whichever act punched the chain, a patch the
 * manufacturer authorised closes it: the chain is still on the paper,
 * and the bar no longer reaches it.
 * @category Lookups
 */
export const spanAsRead = (edition: Pick<Edition, 'copies'>, feature: Readonly<FeatureOrPatch>): Readonly<HorizontalSpan> | undefined => {
    const spans = spansAsReadIn(edition)
    return spans.has(feature.id) ? spans.get(feature.id) : feature.horizontal
}

/**
 * Where along the roll the symbol lies, as its carriers put it, or
 * nothing for a symbol no copy carries.
 *
 * Either end is the median of the carriers' rather than their mean, so
 * that a copy which puts the symbol well away from the rest, torn,
 * stretched or badly aligned there, does not draw it away from where
 * the others agree it lies. Two carriers have the two alike.
 *
 * Only the place is measured. Which track the symbol sits on is not
 * a measurement but a question for a tracker bar, since a note of
 * one pitch sits on exactly one position of a given bar: ask
 * `bar.positionOf`. The carriers cannot answer it, because a copy
 * cut for another system numbers its tracks differently, and one
 * symbol may be carried by copies of both — averaging a red carrier
 * on track 47 with a green one on 45 would give 46, a legal
 * position a semitone away on either bar.
 *
 * A carrier counts with the span the bar reads of it (`spanAsRead`):
 * a patch an authorised act glued over its end shortens the symbol, and
 * one over all of it leaves the carrier out, so that a symbol whose
 * every carrier is closed has no place and is not performed.
 * @category Lookups
 */
export const placeOf = (edition: Pick<Edition, 'copies'>, symbol: AnySymbol): Readonly<HorizontalSpan> | undefined => {
    const spans = placedCarriersOf(edition, symbol).flatMap(carrier => {
        const read = spanAsRead(edition, carrier)
        return read ? [read] : []
    })
    const from = medianOf(spans.map(span => span.from))
    const to = medianOf(spans.map(span => span.to))
    if (from === undefined || to === undefined) return

    return { unit: 'mm', from, to }
}

/**
 * Where the symbol begins, as the median onset of its carriers, or nothing for a symbol without a place.
 * @category Lookups
 */
export const onsetOf = (edition: Pick<Edition, 'copies'>, symbol: AnySymbol): Millimeters | undefined =>
    placeOf(edition, symbol)?.from

/** The symbols by onset, those without a place first; symbols at one place keep their order. */
const inOrderOfPlace = (edition: Pick<Edition, 'copies'>, symbols: readonly Readonly<AnySymbol>[]): Readonly<AnySymbol>[] =>
    symbols
        .map(symbol => ({ symbol, at: onsetOf(edition, symbol) || 0 }))
        .sort((a, b) => a.at - b.at)
        .map(({ symbol }) => symbol)

/** The snapshots of a state asked for so far, by version. */
const snapshotsIn = perState((_: Edition) => new Map<string, readonly Readonly<AnySymbol>[]>())

/**
 * The symbols the version shows: what it and its ancestors insert,
 * each version's deletions striking what it or its ancestors inserted.
 * They are worked out once for each state of the edition, and the list
 * is frozen, since everyone who asks is handed the same one.
 * @category Lookups
 */
export const snapshotOf = (edition: Edition, versionId: string): readonly Readonly<AnySymbol>[] => {
    const known = snapshotsIn(edition)
    const kept = known.get(versionId)
    if (kept) return kept

    const deleted = new Set<string>()
    const symbols = lineageOf(edition, versionId).flatMap(version => {
        deletedBy(version).forEach(id => deleted.add(id))
        return insertedBy(version).filter(symbol => !deleted.has(symbol.id))
    })
    const snapshot = Object.freeze(inOrderOfPlace(edition, symbols))
    known.set(versionId, snapshot)
    return snapshot
}
