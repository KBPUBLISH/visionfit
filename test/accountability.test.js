const assert = require('assert')
const account = require('../accountability')

const friday = new Date(2026, 11, 25) // Friday, Dec 25, 2026
assert.equal(account.localDateKey(friday), '2026-12-25')
assert.match(account.formatDisplayDate(friday), /Friday/)
assert.match(account.formatDisplayDate(friday), /Dec/)
assert.match(account.formatDisplayDate(friday), /25/)

const week = account.weekView(friday, {}, { daysPerWeek: 3, planStartedOn: '2026-12-25', todayKey: '2026-12-25' })
assert.equal(week.length, 7)
assert.equal(week[0].label, 'M')
assert.equal(week[4].today, true)
assert.equal(week[4].status, 'planned')
assert.equal(week[5].status, 'rest')

const startedMonday = '2026-12-21'
const missedThuCalendar = { '2026-12-21': 'trained', '2026-12-23': 'trained' }
const misses = account.missedSessions(friday, missedThuCalendar, {
  daysPerWeek: 3,
  planStartedOn: startedMonday,
  absorbedDays: {}
})
assert.equal(misses.length, 0) // Friday is today; Mon/Wed trained; Tue/Thu rest for 3-day plan

const thuPlan = { daysPerWeek: 4, planStartedOn: startedMonday, absorbedDays: {} }
const thuMisses = account.missedSessions(friday, { '2026-12-21': 'trained', '2026-12-22': 'trained', '2026-12-23': 'trained' }, thuPlan)
assert.equal(thuMisses.length, 1)
assert.equal(thuMisses[0].key, '2026-12-24')
assert.equal(thuMisses[0].short, 'Thu')

const goal = account.projectGoal(friday, {
  ...thuPlan,
  planLength: 12,
  calendar: { '2026-12-21': 'trained', '2026-12-22': 'trained', '2026-12-23': 'trained' }
})
assert.equal(goal.deltaDays, 2)
assert.match(goal.chip, /\+2d/)

const absorbed = account.projectGoal(friday, {
  ...thuPlan,
  absorbedDays: { '2026-12-24': true },
  planLength: 12,
  calendar: { '2026-12-21': 'trained', '2026-12-22': 'trained', '2026-12-23': 'trained' }
})
assert.equal(absorbed.deltaDays, 0)

const workout = {
  mins: 45,
  label: '45 min',
  focus: 'Push, pull, legs.',
  blocks: [
    { area: 'Push', move: 'Press', mins: 12 },
    { area: 'Pull', move: 'Row', mins: 12 },
    { area: 'Legs', move: 'Squat', mins: 11 },
    { area: 'Cardio', move: 'Bike', mins: 10 }
  ]
}
const adapted = account.adaptWorkout(workout, thuMisses[0], 1)
assert.equal(adapted.adjusted, true)
assert.match(adapted.rationale, /missed Thu/)
assert.equal(adapted.blocks.reduce((sum, block) => sum + block.mins, 0), 45)

const manualMiss = account.missedSessions(friday, { '2026-12-22': 'skipped' }, {
  daysPerWeek: 3,
  planStartedOn: '2026-12-25',
  absorbedDays: {}
})
assert.equal(manualMiss.length, 1)
assert.equal(manualMiss[0].key, '2026-12-22')

const toggled = account.togglePastStatus({}, '2026-12-24', '2026-12-25')
assert.equal(toggled['2026-12-24'], 'trained')
assert.equal(account.togglePastStatus(toggled, '2026-12-24', '2026-12-25')['2026-12-24'], 'skipped')

const evaluation = account.evaluate({
  today: friday,
  calendar: { '2026-12-21': 'trained', '2026-12-22': 'trained', '2026-12-23': 'trained' },
  daysPerWeek: 4,
  planStartedOn: startedMonday,
  planLength: 12,
  duration: 45,
  build: 1,
  workout,
  analysis: { start: { weightKg: 68 }, goal: { weightKg: 61 } }
})
assert.equal(evaluation.displayDate.includes('Friday'), true)
assert.equal(evaluation.weight.status, 'Slightly Behind')
assert.equal(evaluation.recommendation.adjusted, true)

console.log('accountability tests passed')
console.log({
  date: account.formatDisplayDate(friday),
  chip: goal.chip,
  rationale: adapted.rationale
})
