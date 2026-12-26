(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory()
  else root.VFPhys = factory()
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const round1 = n => Math.round(Number(n) * 10) / 10
  const round0 = n => Math.round(Number(n))
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n))
  const GOAL_NAMES = ['Lean', 'Athletic', 'Muscular']

  function heightM(heightCm) {
    return Math.max(0.9, Number(heightCm) || 168) / 100
  }

  function bmiOf(weightKg, heightCm) {
    const m = heightM(heightCm)
    return weightKg / (m * m)
  }

  function goalBodyFat(build, sex) {
    if (build === 0) return sex === 'male' ? 12 : 20
    if (build === 2) return sex === 'male' ? 14 : 22
    return sex === 'male' ? 15 : 23
  }

  function composition(weightKg, bodyFat, heightCm, sex) {
    const weight = Math.max(30, Number(weightKg) || 68)
    const fatPct = clamp(Number(bodyFat) || 25, 3, 60)
    const fatMass = weight * fatPct / 100
    const leanMass = weight - fatMass
    const smmRatio = sex === 'male' ? 0.55 : 0.50
    const skeletalMuscle = leanMass * smmRatio
    return {
      weightKg: round1(weight),
      bodyFat: round1(fatPct),
      fatMassKg: round1(fatMass),
      leanMassKg: round1(leanMass),
      leanPct: round1(100 - fatPct),
      skeletalMuscleKg: round1(skeletalMuscle),
      skeletalPct: round1(skeletalMuscle / weight * 100),
      bmi: round1(bmiOf(weight, heightCm)),
      bmr: round0(370 + 21.6 * leanMass)
    }
  }

  function statusFromRange(value, low, high, labels) {
    if (value < low) return labels[0]
    if (value > high) return labels[2]
    return labels[1]
  }

  function markerPct(value, min, max) {
    if (!(max > min)) return 50
    return clamp(((value - min) / (max - min)) * 100, 2, 98)
  }

  function rangesFor(heightCm, sex) {
    const h2 = heightM(heightCm) ** 2
    const male = sex === 'male'
    return {
      weight: { low: 18.5 * h2, high: 24.9 * h2, min: 16 * h2, max: 32 * h2, labels: ['Low', 'Standard', 'High'] },
      bmi: { low: 18.5, high: 24.9, min: 15, max: 35, labels: ['Low', 'Standard', 'High'] },
      bodyFat: male
        ? { low: 8, high: 20, min: 4, max: 36, labels: ['Very Low', 'Standard', 'High'] }
        : { low: 16, high: 28, min: 10, max: 45, labels: ['Very Low', 'Standard', 'High'] },
      fatMass: male
        ? { low: 0.08 * 22 * h2, high: 0.20 * 24.9 * h2, min: 3, max: 40, labels: ['Very Low', 'Standard', 'High'] }
        : { low: 0.16 * 22 * h2, high: 0.28 * 24.9 * h2, min: 6, max: 45, labels: ['Very Low', 'Standard', 'High'] },
      leanMass: male
        ? { low: 0.80 * 18.5 * h2, high: 0.92 * 24.9 * h2, min: 30, max: 80, labels: ['Low', 'Standard', 'High'] }
        : { low: 0.72 * 18.5 * h2, high: 0.84 * 24.9 * h2, min: 25, max: 65, labels: ['Low', 'Standard', 'High'] },
      leanPct: male
        ? { low: 80, high: 92, min: 64, max: 96, labels: ['Low', 'Standard', 'High'] }
        : { low: 72, high: 84, min: 55, max: 90, labels: ['Low', 'Standard', 'High'] },
      skeletal: male
        ? { low: 33, high: 39, min: 24, max: 48, labels: ['Low', 'Standard', 'High'] }
        : { low: 24, high: 30, min: 16, max: 40, labels: ['Low', 'Standard', 'High'] }
    }
  }

  function rated(comp, heightCm, sex) {
    const ranges = rangesFor(heightCm, sex)
    const pack = (key, value, range, display) => ({
      key,
      value,
      display,
      status: statusFromRange(value, range.low, range.high, range.labels),
      low: range.low,
      high: range.high,
      min: range.min,
      max: range.max,
      marker: markerPct(value, range.min, range.max),
      standardStart: markerPct(range.low, range.min, range.max),
      standardEnd: markerPct(range.high, range.min, range.max)
    })
    return {
      weight: pack('weight', comp.weightKg, ranges.weight, comp.weightKg),
      bmi: pack('bmi', comp.bmi, ranges.bmi, comp.bmi),
      bodyFat: pack('bodyFat', comp.bodyFat, ranges.bodyFat, comp.bodyFat),
      fatMass: pack('fatMass', comp.fatMassKg, ranges.fatMass, comp.fatMassKg),
      leanMass: pack('leanMass', comp.leanMassKg, ranges.leanMass, comp.leanMassKg),
      leanPct: pack('leanPct', comp.leanPct, ranges.leanPct, comp.leanPct),
      skeletal: pack('skeletal', comp.skeletalPct, ranges.skeletal, comp.skeletalMuscleKg),
      bmr: { key: 'bmr', value: comp.bmr, display: comp.bmr, status: 'Estimate' }
    }
  }

  function activityFactor(plan) {
    const days = Number(plan && plan.days) || 3
    const duration = Number(plan && plan.duration) || 45
    let factor = ({ 2: 1.375, 3: 1.46, 4: 1.55, 5: 1.64 })[days] || 1.46
    if (duration >= 60) factor += 0.03
    if (duration <= 30) factor -= 0.03
    return factor
  }

  function monthlyLeanGain(build, experience) {
    const table = [
      [0.12, 0.06, 0.03],
      [0.22, 0.12, 0.06],
      [0.45, 0.25, 0.12]
    ]
    return table[clamp(build, 0, 2)][clamp(experience, 0, 2)]
  }

  function monthlyFatLoss(build, weightKg, nutrition) {
    const weeklyPct = [0.0065, 0.005, 0.0035][clamp(build, 0, 2)]
    const nutritionScale = [0.82, 1, 1.08][clamp(nutrition, 0, 2)] || 1
    return Math.min(weightKg * weeklyPct * nutritionScale * 4.345, 3.2)
  }

  function achievableGoal(start, build, sex, plan) {
    const months = clamp(Number(plan && plan.length) || 12, 3, 12)
    const experience = clamp(Number(plan && plan.experience) || 1, 0, 2)
    const nutrition = clamp(Number(plan && plan.nutrition) || 1, 0, 2)
    const targetFat = goalBodyFat(build, sex)
    const startFatMass = start.weightKg * start.bodyFat / 100
    const startLean = start.weightKg - startFatMass
    const fatLossCap = monthlyFatLoss(build, start.weightKg, nutrition) * months
    const leanGainCap = monthlyLeanGain(build, experience) * months * ((Number(plan && plan.days) || 3) >= 4 ? 1.08 : 1)
    let goalLean = startLean + leanGainCap
    let goalFatMass = startFatMass
    if (start.bodyFat > targetFat + 0.4) {
      const idealFatMass = (startLean + leanGainCap) * targetFat / (100 - targetFat)
      goalFatMass = Math.max(idealFatMass, startFatMass - fatLossCap)
    } else if (build === 2 && start.bodyFat < targetFat - 0.4) {
      goalFatMass = Math.min(startFatMass + months * 0.12, start.weightKg * targetFat / 100)
    }
    const goalWeight = goalLean + goalFatMass
    const goalFat = goalWeight ? goalFatMass / goalWeight * 100 : targetFat
    return composition(goalWeight, goalFat, start.heightCm, sex)
  }

  function easeFat(t) {
    return 1 - Math.pow(1 - t, 1.18)
  }

  function mixComposition(start, goal, t, heightCm, sex) {
    const fatT = easeFat(t)
    const fatMass = start.fatMassKg + (goal.fatMassKg - start.fatMassKg) * fatT
    const leanMass = start.leanMassKg + (goal.leanMassKg - start.leanMassKg) * t
    const weight = fatMass + leanMass
    const bodyFat = weight ? fatMass / weight * 100 : start.bodyFat
    return composition(weight, bodyFat, heightCm, sex)
  }

  function milestoneMonths(planLength) {
    const length = clamp(Number(planLength) || 12, 3, 12)
    const months = [0]
    for (let m = 3; m <= length; m += 3) months.push(m)
    if (months[months.length - 1] !== length) months.push(length)
    return months
  }

  function macrosFor(comp, tdee, build, diet) {
    const proteinPerKg = [1.9, 1.8, 2.1][clamp(build, 0, 2)]
    let protein = round0(comp.leanMassKg * proteinPerKg)
    protein = clamp(protein, 90, 220)
    const fatShare = diet === 2 ? 0.28 : 0.26
    let fat = round0((tdee * fatShare) / 9)
    fat = clamp(fat, 40, 110)
    let carbs = round0((tdee - protein * 4 - fat * 9) / 4)
    if (carbs < 80) {
      carbs = 80
      fat = Math.max(35, round0((tdee - protein * 4 - carbs * 4) / 9))
    }
    const kcal = protein * 4 + carbs * 4 + fat * 9
    return { kcal, protein, carbs, fat }
  }

  function weeklyRhythm(daily, days) {
    const trainDays = clamp(Number(days) || 3, 2, 5)
    const restDays = 7 - trainDays
    const bump = 180
    const drop = round0(bump * trainDays / restDays)
    const train = {
      kcal: daily.kcal + bump,
      protein: daily.protein,
      carbs: daily.carbs + 40,
      fat: Math.max(35, daily.fat - 4)
    }
    train.kcal = train.protein * 4 + train.carbs * 4 + train.fat * 9
    const rest = {
      kcal: Math.max(1400, daily.kcal - drop),
      protein: daily.protein,
      carbs: Math.max(80, daily.carbs - 35),
      fat: daily.fat + 4
    }
    rest.kcal = rest.protein * 4 + rest.carbs * 4 + rest.fat * 9
    const week = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day, i) => {
      const training = [0, 2, 4, 1, 5].slice(0, trainDays).includes(i)
      const macros = training ? train : rest
      return { day, training, ...macros }
    })
    return { trainDays, restDays, train, rest, week }
  }

  function mealPlan(diet, build, daily) {
    const proteins = [
      ['Chicken', 'Salmon', 'Greek yogurt'],
      ['Chickpeas', 'Eggs', 'Greek yogurt'],
      ['Chickpeas', 'Tofu', 'Soy yogurt']
    ][clamp(diet, 0, 2)]
    const snack = [
      ['Apple and walnuts', 'Banana and whole-grain toast', proteins[2] + ' with berries'][clamp(build, 0, 2)],
      ['Pear and almonds', 'Rice cakes and hummus', proteins[2] + ' with banana'],
      ['Apple and tahini', 'Oat bar', proteins[2] + ' with seeds']
    ][clamp(diet, 0, 2)]
    return [
      { slot: 'Breakfast', text: proteins[2] + ' with oats, berries and walnuts', share: 0.25 },
      { slot: 'Lunch', text: proteins[0] + ' with brown rice, greens and avocado', share: 0.32 },
      { slot: 'Snack', text: snack, share: 0.13 },
      { slot: 'Dinner', text: proteins[1] + ' with roasted vegetables and quinoa', share: 0.30 }
    ].map(meal => ({
      ...meal,
      kcal: round0(daily.kcal * meal.share),
      protein: round0(daily.protein * meal.share)
    }))
  }

  function journeyCopy(start, goal, plan, sex) {
    const months = clamp(Number(plan && plan.length) || 12, 3, 12)
    const name = GOAL_NAMES[clamp(Number(plan && plan.build) || 0, 0, 2)]
    const weightDelta = round1(goal.weightKg - start.weightKg)
    const fatDelta = round1(goal.fatMassKg - start.fatMassKg)
    const leanDelta = round1(goal.leanMassKg - start.leanMassKg)
    const bmiDelta = round1(goal.bmi - start.bmi)
    const weightPhrase = weightDelta < -0.2
      ? 'lose about ' + Math.abs(weightDelta).toFixed(1) + ' kg'
      : weightDelta > 0.2
        ? 'gain about ' + weightDelta.toFixed(1) + ' kg'
        : 'hold weight nearly steady'
    return {
      title: name + ' journey · ' + months + ' months',
      summary: 'From this baseline, the plan aims to ' + weightPhrase + ' while dropping about ' + Math.abs(Math.min(0, fatDelta)).toFixed(1) + ' kg of fat and adding about ' + Math.max(0, leanDelta).toFixed(1) + ' kg of lean mass. BMI moves from ' + start.bmi.toFixed(1) + ' to ' + goal.bmi.toFixed(1) + '.',
      weightDelta,
      fatDelta,
      leanDelta,
      bmiDelta,
      months,
      sex
    }
  }

  function analyze(input) {
    const sex = input.sex === 'male' ? 'male' : 'female'
    const heightCm = clamp(Number(input.heightCm) || 168, 90, 230)
    const weightKg = clamp(Number(input.weightKg) || 68, 30, 250)
    const bodyFat = clamp(Number(input.bodyFat) || 25, 3, 60)
    const plan = {
      build: clamp(Number(input.build) || 0, 0, 2),
      length: clamp(Number(input.length) || 12, 3, 12),
      days: clamp(Number(input.days) || 3, 2, 5),
      duration: [30, 45, 60].includes(Number(input.duration)) ? Number(input.duration) : 45,
      diet: clamp(Number(input.diet) || 0, 0, 2),
      kit: clamp(Number(input.kit) || 1, 0, 2),
      nutrition: clamp(Number(input.nutrition) || 1, 0, 2),
      experience: clamp(Number(input.experience) || 1, 0, 2)
    }
    const start = composition(weightKg, bodyFat, heightCm, sex)
    const goal = achievableGoal({ ...start, heightCm }, plan.build, sex, plan)
    const months = []
    for (let month = 0; month <= 12; month++) {
      const t = clamp(month / plan.length, 0, 1)
      const point = month === 0 ? start : mixComposition(start, goal, t, heightCm, sex)
      months.push({ month, t: round1(t * 100) / 100, ...point, ratings: rated(point, heightCm, sex) })
    }
    const tdee = round0(start.bmr * activityFactor(plan))
    const calorieShift = plan.build === 2
      ? (start.bodyFat > goalBodyFat(2, sex) + 2 ? -180 : 180)
      : plan.build === 0 ? -420 : -220
    const dailyTarget = clamp(tdee + calorieShift, 1400, 3800)
    const daily = macrosFor(start, dailyTarget, plan.build, plan.diet)
    const rhythm = weeklyRhythm(daily, plan.days)
    const journey = journeyCopy(start, goal, plan, sex)
    return {
      version: 1,
      source: 'deterministic',
      sex,
      heightCm,
      plan,
      start: { ...start, ratings: rated(start, heightCm, sex) },
      goal: { ...goal, ratings: rated(goal, heightCm, sex) },
      months,
      tdee,
      daily,
      rhythm,
      meals: mealPlan(plan.diet, plan.build, daily),
      journey,
      analyzedAt: Date.now()
    }
  }

  function monthPoint(analysis, month) {
    if (!analysis || !Array.isArray(analysis.months)) return null
    const i = clamp(Math.round(Number(month) || 0), 0, 12)
    return analysis.months[i] || analysis.months[analysis.months.length - 1]
  }

  return {
    round1,
    composition,
    rated,
    rangesFor,
    analyze,
    monthPoint,
    goalBodyFat,
    GOAL_NAMES,
    milestoneMonths
  }
})
