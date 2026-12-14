/**
 * A confirmed line with no description gets its title, not an AI-written summary.
 * Pure — touches no database and no network.
 *
 *   npx tsx scripts/agenda-title-only-details-check.mts
 */
import assert from 'node:assert/strict'
import { titleOnlyDetails } from '../src/lib/agenda-title-only-details'

// VN43915, 22 Dec: AppleSystem has no text for the lantern boat; the model fixed
// the spelling in toPoint ("putting lantern") and wrote its own paragraph.
const lantern = { date: '2026-12-22', title: 'Boat for puting larntern on River ticket only' }
const lanternRow = { date: '2026-12-22', toPoint: 'Boat for putting lantern on River ticket only' }
assert.equal(titleOnlyDetails(lanternRow, [lantern]), 'Boat for puting larntern on River ticket only')

// The day's other tour (it has its own AppleSystem text) is not touched.
assert.equal(titleOnlyDetails({ date: '2026-12-22', toPoint: 'Half-day Hoi An Tour with entrance' }, [lantern]), null)
// Another date → not matched.
assert.equal(titleOnlyDetails({ ...lanternRow, date: '2026-12-23' }, [lantern]), null)
// Date objects are fine.
assert.equal(titleOnlyDetails({ ...lanternRow, date: new Date('2026-12-22T00:00:00Z') }, [lantern]), lantern.title)
// Verbatim title, or the row's label inside the title.
assert.equal(titleOnlyDetails({ date: '2026-12-22', toPoint: 'Water Puppet Show' }, [{ date: '2026-12-22', title: 'Thang Long Water Puppet Show tickets' }]), 'Thang Long Water Puppet Show tickets')
// Too few shared words → keep the row's details.
assert.equal(titleOnlyDetails({ date: '2026-12-22', toPoint: 'Hoi An night market walk' }, [lantern]), null)
// Two empty lines that match the row equally well → ambiguous, keep the details.
assert.equal(titleOnlyDetails({ date: '2026-12-22', toPoint: 'River boat ticket' }, [
  { date: '2026-12-22', title: 'River boat ticket morning' },
  { date: '2026-12-22', title: 'River boat ticket evening' },
]), null)
// No toPoint → nothing to match on.
assert.equal(titleOnlyDetails({ date: '2026-12-22', toPoint: null }, [lantern]), null)

console.log('agenda-title-only-details-check: all assertions passed')
