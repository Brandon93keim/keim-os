// Birthdays are stored as all-day events of type "birthday" that repeat
// yearly. The master's start_time is the actual birth date (birth year
// included), so the age on any occurrence is occurrenceYear - birthYear.

export const BIRTHDAY_COLOR = "#DB2777" // pink-600
export const BIRTHDAY_RRULE = "RRULE:FREQ=YEARLY"

const PREFIX = "🎂 "
const SUFFIX = "'s Birthday"

export function birthdayTitle(name: string): string {
  const clean = birthdayNameFromTitle(name).trim()
  return `${PREFIX}${clean}${SUFFIX}`
}

export function birthdayNameFromTitle(title: string): string {
  let t = title.trim()
  if (t.startsWith(PREFIX.trim())) t = t.slice(PREFIX.trim().length).trim()
  if (t.endsWith(SUFFIX)) t = t.slice(0, -SUFFIX.length)
  return t.trim()
}

export function ageOn(birthDate: Date, occurrence: Date): number {
  return occurrence.getFullYear() - birthDate.getFullYear()
}
