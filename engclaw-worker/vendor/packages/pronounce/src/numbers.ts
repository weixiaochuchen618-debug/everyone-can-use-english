/**
 * Transcription models write numbers as digits. Comparing a transcript with a text needs them as
 * words, the way they are said.
 */
const ONES = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
]
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']

function underThousand(n: number): string[] {
  const hundreds = Math.floor(n / 100)
  const rest = n % 100
  const low =
    rest === 0
      ? []
      : rest < 20
        ? [ONES[rest]!]
        : [TENS[Math.floor(rest / 10)]!, ...(rest % 10 ? [ONES[rest % 10]!] : [])]
  if (!hundreds) return low
  return [ONES[hundreds]!, 'hundred', ...(low.length ? ['and', ...low] : [])]
}

function cardinal(n: number): string {
  if (n === 0) return ONES[0]!
  const words: string[] = []
  for (const [size, name] of [
    [1_000_000, 'million'],
    [1000, 'thousand'],
  ] as const) {
    const count = Math.floor(n / size)
    if (count) words.push(...underThousand(count), name)
    n %= size
  }
  if (n) words.push(...(words.length && n < 100 ? ['and'] : []), ...underThousand(n))
  return words.join(' ')
}

/** A whole number standing on its own, with or without thousands separators. */
const WHOLE = /(?<![\w.,:])(\d{1,3}(?:,\d{3})+|\d+)(?![\w:]|[.,]\d)/g

export function spellNumbers(text: string): string {
  return text.replace(WHOLE, (digits) => {
    const n = Number(digits.replaceAll(',', ''))
    return n < 1_000_000_000 ? cardinal(n) : digits
  })
}
