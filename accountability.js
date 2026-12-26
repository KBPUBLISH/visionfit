(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory()
  else root.VFAccount = factory()
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const DAY_MS = 24 * 60 * 60 * 1000
  const WEEK_LABELS = ['M', 'T', 'W', 'T', 'F', 'S', 'S']
  const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
  const TRAIN_INDEX = {
    2: [0, 3],
    3: [0, 2, 4],
    4: [0, 1, 3, 5],
    5: [0, 1, 2, 4, 5]
  }

  function pad(n) {
    return String(n).padStart(2, '0')
  }

  function localDateKey(date) {
    const d = date instanceof Date ? date : new Date(date)
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
  }

  function parseDateKey(key) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''))
    if (!match) return null
    return new Date(+match[1], +match[2] - 1, +match[3])
  }

  function addDays(date, days) {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate())
    d.setDate(d.getDate() + days)
    return d
  }

  function addMonths(date, months) {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate())
    d.setMonth(d.getMonth() + months)
    return d
  }

  function formatDisplayDate(date, locale) {
    return new Intl.DateTimeFormat(locale || 'en-US', {
      weekday: 'long',
      month: 'short',
      day: 'numeric'
    }).format(date instanceof Date ? date : new Date(date))
  }

  function formatGoalDate(date, locale) {
    const d = date instanceof Date ? date : new Date(date)
    const opts = { month: 'short', day: 'numeric' }
    if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric'
    return new Intl.DateTimeFormat(locale || 'en-US', opts).format(d)
  }

  function mondayIndex(date) {
    return (date.getDay() + 6) % 7
  }

  function startOfWeek(date) {
    return addDays(date, -mondayIndex(date))
  }

  function trainingWeekdays(daysPerWeek) {
    return TRAIN_INDEX[daysPerWeek] || TRAIN_INDEX[3]
  }

  function isTrainingDay(date, daysPerWeek) {
    return trainingWeekdays(daysPerWeek).includes(mondayIndex(date))
  }

  function plannedStatus(date, daysPerWeek) {
    return isTrainingDay(date, daysPerWeek) ? 'planned' : 'rest'
  }

  function resolveStatus(dateKey, calendar, options) {
    const stored = calendar && calendar[dateKey]
    if (stored === 'trained' || stored === 'skipped' || stored === 'rest' || stored === 'planned') return stored
    const date = parseDateKey(dateKey)
    if (!date) return 'rest'
    const todayKey = options.todayKey
    const startedKey = options.planStartedOn || todayKey
    const planned = plannedStatus(date, options.daysPerWeek)
    if (dateKey > todayKey) return planned
    if (dateKey === todayKey) return planned
    if (dateKey < startedKey) return planned === 'planned' ? 'rest' : 'rest'
    return planned === 'planned' ? 'skipped' : 'rest'
  }

  function weekView(today, calendar, options) {
    const start = startOfWeek(today)
    const todayKey = localDateKey(today)
    return WEEK_LABELS.map((label, i) => {
      const date = addDays(start, i)
      const key = localDateKey(date)
      const status = resolveStatus(key, calendar, { ...options, todayKey })
      return {
        key,
        label,
        name: WEEKDAY_NAMES[i],
        date,
        day: date.getDate(),
        status,
        today: key === todayKey,
        past: key < todayKey,
        future: key > todayKey,
        missed: status === 'skipped'
      }
    })
  }

  function missedSessions(today, calendar, options) {
    const todayKey = localDateKey(today)
    const started = parseDateKey(options.planStartedOn) || today
    const absorbed = options.absorbedDays || {}
    const keys = new Set()
    for (let d = new Date(started.getFullYear(), started.getMonth(), started.getDate()); localDateKey(d) < todayKey; d = addDays(d, 1)) {
      keys.add(localDateKey(d))
    }
    Object.keys(calendar || {}).forEach(key => {
      if (key < todayKey) keys.add(key)
    })
    return [...keys].sort().filter(key => resolveStatus(key, calendar, { ...options, todayKey }) === 'skipped' && !absorbed[key]).map(key => {
      const date = parseDateKey(key)
      return {
        key,
        date,
        name: WEEKDAY_NAMES[mondayIndex(date)],
        short: WEEKDAY_NAMES[mondayIndex(date)].slice(0, 3)
      }
    })
  }

  function shiftDays(missCount) {
    return Math.max(0, missCount) * 2
  }

  function projectGoal(today, options) {
    const started = parseDateKey(options.planStartedOn) || today
    const length = Math.max(3, Number(options.planLength) || 12)
    const base = addMonths(started, length)
    const misses = missedSessions(today, options.calendar || {}, options)
    const delta = shiftDays(misses.length)
    const projected = addDays(base, delta)
    return {
      baseDate: base,
      projectedDate: projected,
      baseKey: localDateKey(base),
      projectedKey: localDateKey(projected),
      deltaDays: delta,
      misses,
      chip: 'Goal: ' + formatGoalDate(projected) + (delta ? ' (+' + delta + 'd)' : ''),
      behind: delta > 0
    }
  }

  function weekVolume(today, calendar, options) {
    const week = weekView(today, calendar, options)
    const duration = Number(options.duration) || 45
    const planned = week.filter(day => isTrainingDay(day.date, options.daysPerWeek)).length
    const trained = week.filter(day => day.status === 'trained').length
    const missed = week.filter(day => day.missed).length
    return {
      planned,
      trained,
      missed,
      plannedMins: planned * duration,
      trainedMins: trained * duration,
      deltaMins: (trained - planned) * duration
    }
  }

  function projectedWeight(analysis, behind) {
    const goal = analysis && analysis.goal ? analysis.goal.weightKg : null
    const start = analysis && analysis.start ? analysis.start.weightKg : null
    return {
      weightKg: goal,
      startKg: start,
      status: behind ? 'Slightly Behind' : 'On Track'
    }
  }

  function missedFocus(build, miss) {
    if (build === 2) return 'Added shoulder/push volume'
    if (build === 0) return 'Added catch-up conditioning'
    return 'Added catch-up sets for the missed ' + (miss && miss.short ? miss.short : 'session')
  }

  function adaptWorkout(workout, miss, build) {
    if (!workout) return null
    const blocks = (workout.blocks || []).map(block => ({ ...block }))
    if (!blocks.length) return { ...workout, blocks, adjusted: false }
    const prefer = build === 2 ? /shoulder|chest|push|arms/i : build === 0 ? /cardio|condition/i : /push|pull|legs|hinge|power/i
    let target = blocks.find(block => prefer.test(block.area) || prefer.test(block.move)) || blocks[0]
    const donor = [...blocks].reverse().find(block => block !== target && block.mins > 8) || blocks[blocks.length - 1]
    if (donor && donor !== target && donor.mins > 8) {
      donor.mins -= 2
      target.mins += 2
    } else {
      target.mins += 2
    }
    return {
      ...workout,
      blocks,
      adjusted: true,
      rationale: 'Adjusted for missed ' + (miss && miss.short ? miss.short : 'session') + ' · ' + missedFocus(build, miss),
      focus: (workout.focus || '') + ' Catch-up volume is folded into today.'
    }
  }

  function todayRecommendation(today, calendar, options, workout) {
    const misses = missedSessions(today, calendar, options)
    const latest = misses[misses.length - 1] || null
    const keepOriginal = options.keepOriginal === true
    const adapted = latest && !keepOriginal ? adaptWorkout(workout, latest, options.build) : { ...workout, blocks: (workout.blocks || []).map(block => ({ ...block })), adjusted: false, rationale: '' }
    return {
      misses,
      latestMiss: latest,
      workout: adapted,
      adjusted: !!adapted.adjusted
    }
  }

  function evaluate(input) {
    const today = input.today instanceof Date ? input.today : new Date()
    const calendar = input.calendar || {}
    const options = {
      daysPerWeek: input.daysPerWeek || 3,
      planStartedOn: input.planStartedOn || localDateKey(today),
      planLength: input.planLength || 12,
      duration: input.duration || 45,
      build: input.build || 0,
      absorbedDays: input.absorbedDays || {},
      keepOriginal: !!input.keepOriginal,
      calendar
    }
    const week = weekView(today, calendar, options)
    const goal = projectGoal(today, options)
    const volume = weekVolume(today, calendar, options)
    const weight = projectedWeight(input.analysis, goal.behind)
    const recommendation = todayRecommendation(today, calendar, options, input.workout)
    return {
      todayKey: localDateKey(today),
      displayDate: formatDisplayDate(today),
      week,
      goal,
      volume,
      weight,
      recommendation
    }
  }

  function togglePastStatus(calendar, dateKey, todayKey) {
    if (!dateKey || dateKey > todayKey) return calendar
    const next = { ...(calendar || {}) }
    next[dateKey] = next[dateKey] === 'trained' ? 'skipped' : 'trained'
    return next
  }

  return {
    localDateKey,
    parseDateKey,
    formatDisplayDate,
    formatGoalDate,
    startOfWeek,
    trainingWeekdays,
    isTrainingDay,
    resolveStatus,
    weekView,
    missedSessions,
    projectGoal,
    weekVolume,
    projectedWeight,
    adaptWorkout,
    todayRecommendation,
    evaluate,
    togglePastStatus,
    addDays,
    addMonths,
    DAY_MS
  }
})
