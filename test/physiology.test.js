const assert = require('assert')
const phys = require('../physiology')

const start = phys.analyze({
  heightCm: 168,
  weightKg: 68,
  bodyFat: 32,
  sex: 'female',
  build: 1,
  length: 12,
  days: 3,
  duration: 45,
  diet: 0,
  nutrition: 1,
  experience: 1
})

assert.equal(start.months.length, 13)
assert.ok(start.start.bmi > 24 && start.start.bmi < 25)
assert.ok(start.months[3].weightKg < start.months[0].weightKg)
assert.ok(start.months[6].weightKg < start.months[3].weightKg)
assert.ok(start.months[9].weightKg < start.months[6].weightKg)
assert.ok(start.months[12].weightKg < start.months[9].weightKg)
assert.ok(start.months[12].bodyFat < start.months[0].bodyFat)
assert.ok(start.daily.kcal >= 1400)
assert.equal(start.rhythm.week.length, 7)
assert.ok(start.rhythm.train.kcal > start.rhythm.rest.kcal)
assert.equal(start.start.ratings.bmi.status, 'Standard')

const muscular = phys.analyze({
  heightCm: 178,
  weightKg: 74,
  bodyFat: 16,
  sex: 'male',
  build: 2,
  length: 12,
  days: 4,
  duration: 60,
  experience: 0
})
assert.ok(muscular.months[12].leanMassKg > muscular.months[0].leanMassKg)
assert.ok(muscular.daily.protein > start.daily.protein)

const imperialKg = 150 / 2.2046226218
const imperial = phys.composition(imperialKg, 28, 165, 'female')
assert.ok(Math.abs(imperial.weightKg * 2.2046226218 - 150) < 0.2)

console.log('physiology tests passed')
console.log({
  startKg: start.months[0].weightKg,
  m3: start.months[3].weightKg,
  m6: start.months[6].weightKg,
  m9: start.months[9].weightKg,
  m12: start.months[12].weightKg,
  daily: start.daily,
  journey: start.journey.summary
})
