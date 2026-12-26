import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import type { DateKey } from '../src/contract'
import { dateLib, label, parse, shift, today } from '../src/date'

const k = (s: string) => s as DateKey
const local = (y: number, mo: number, d: number, h: number, mi = 0) => new Date(y, mo - 1, d, h, mi)
const utc = (y: number, mo: number, d: number, h: number, mi = 0) => new Date(Date.UTC(y, mo - 1, d, h, mi))

function inZone(tz: string) {
  beforeAll(() => {
    vi.stubEnv('TZ', tz)
  })
  afterAll(() => {
    vi.unstubAllEnvs()
  })
}

const zones = [
  { tz: 'America/New_York', winter: 300, summer: 240 },
  { tz: 'Asia/Shanghai', winter: -480, summer: -480 },
  { tz: 'Pacific/Kiritimati', winter: -840, summer: -840 },
]

describe.each(zones)('in $tz', ({ tz, winter, summer }) => {
  inZone(tz)

  test('the runtime picks up the zone change', () => {
    expect(utc(2026, 1, 15, 12).getTimezoneOffset()).toBe(winter)
    expect(utc(2026, 7, 15, 12).getTimezoneOffset()).toBe(summer)
  })

  describe('today', () => {
    test('03:59 still belongs to the previous day', () => {
      expect(today(local(2026, 9, 27, 3, 59))).toBe('2026-09-26')
    })

    test('04:00 starts the new day', () => {
      expect(today(local(2026, 9, 27, 4, 0))).toBe('2026-09-27')
    })

    test('midnight belongs to the previous day', () => {
      expect(today(local(2026, 9, 27, 0, 0))).toBe('2026-09-26')
    })

    test('23:30 stays on the same day', () => {
      expect(today(local(2026, 9, 27, 23, 30))).toBe('2026-09-27')
    })

    test('early hours of New Year fall back into the old year', () => {
      expect(today(local(2027, 1, 1, 2, 0))).toBe('2026-12-31')
    })

    test('early hours of March 1 in a leap year fall back to Feb 29', () => {
      expect(today(local(2028, 3, 1, 1, 0))).toBe('2028-02-29')
    })

    test('zero-pads month and day', () => {
      expect(today(local(2026, 1, 5, 10))).toBe('2026-01-05')
    })

    test('output is a valid key', () => {
      const t = today(local(2026, 9, 27, 12))
      expect(parse(t)).toBe(t)
    })
  })

  describe('shift', () => {
    test('0 days is identity', () => {
      expect(shift(k('2026-09-27'), 0)).toBe('2026-09-27')
      expect(shift(k('2026-09-27'), -0)).toBe('2026-09-27')
    })

    test('crosses the November DST end', () => {
      expect(shift(k('2026-11-01'), 1)).toBe('2026-11-02')
      expect(shift(k('2026-11-01'), -1)).toBe('2026-10-31')
      expect(shift(k('2026-10-31'), 1)).toBe('2026-11-01')
      expect(shift(k('2026-11-02'), -1)).toBe('2026-11-01')
    })

    test('crosses the March DST start', () => {
      expect(shift(k('2026-03-08'), 1)).toBe('2026-03-09')
      expect(shift(k('2026-03-08'), -1)).toBe('2026-03-07')
      expect(shift(k('2026-03-07'), 1)).toBe('2026-03-08')
      expect(shift(k('2026-03-09'), -1)).toBe('2026-03-08')
    })

    test('steps onto and off a leap day', () => {
      expect(shift(k('2028-02-29'), 1)).toBe('2028-03-01')
      expect(shift(k('2028-02-29'), -1)).toBe('2028-02-28')
      expect(shift(k('2028-02-28'), 1)).toBe('2028-02-29')
      expect(shift(k('2028-03-01'), -1)).toBe('2028-02-29')
      expect(shift(k('2026-02-28'), 1)).toBe('2026-03-01')
    })

    test('crosses the year boundary both ways', () => {
      expect(shift(k('2026-12-31'), 1)).toBe('2027-01-01')
      expect(shift(k('2027-01-01'), -1)).toBe('2026-12-31')
    })

    test('moves by 31 days across uneven months', () => {
      expect(shift(k('2026-01-31'), 31)).toBe('2026-03-03')
      expect(shift(k('2026-03-03'), -31)).toBe('2026-01-31')
      expect(shift(k('2026-09-27'), 31)).toBe('2026-10-28')
      expect(shift(k('2026-10-28'), -31)).toBe('2026-09-27')
    })

    test('moves by 365 days, landing a day short in a leap year', () => {
      expect(shift(k('2026-09-27'), 365)).toBe('2027-09-27')
      expect(shift(k('2027-09-27'), -365)).toBe('2026-09-27')
      expect(shift(k('2028-01-01'), 365)).toBe('2028-12-31')
      expect(shift(k('2028-12-31'), -365)).toBe('2028-01-01')
    })

    test('walking one day at a time covers 2026-2028 with no gaps or repeats', () => {
      let d = k('2026-01-01')
      for (let i = 0; i < 1096; i++) {
        const next = shift(d, 1)
        expect(next > d).toBe(true)
        expect(parse(next)).toBe(next)
        expect(shift(next, -1)).toBe(d)
        d = next
      }
      expect(d).toBe('2029-01-01')
      expect(shift(k('2026-01-01'), 1096)).toBe('2029-01-01')
    })

    test('years below 100 are not read as 19xx', () => {
      expect(shift(k('0099-12-31'), 1)).toBe('0100-01-01')
      expect(shift(k('0100-01-01'), -1)).toBe('0099-12-31')
    })
  })

  describe('parse', () => {
    test.each(['2026-09-27', '2026-01-01', '2026-12-31', '2028-02-29', '2026-04-30', '0050-06-15'])(
      'accepts %s',
      s => {
        expect(parse(s)).toBe(s)
      },
    )

    test.each([
      '2026-02-30',
      '2027-02-29',
      '2026-04-31',
      '2026-13-01',
      '2026-00-10',
      '2026-09-00',
      '2026-9-7',
      '2026-09-7',
      '26-09-27',
      '20260927',
      '2026/09/27',
      '2026-09-27T00:00',
      ' 2026-09-27',
      '2026-09-27 ',
      '2026-09-27\n',
      '+02026-09-27',
      '２０２６-09-27',
      '',
    ])('rejects %j', s => {
      expect(parse(s)).toBeNull()
    })
  })

  describe('label', () => {
    test('formats a Sunday', () => {
      expect(label(k('2026-09-27'))).toBe('2026年9月27日 周日')
    })

    test('formats a Monday', () => {
      expect(label(k('2026-09-28'))).toBe('2026年9月28日 周一')
    })

    test('drops leading zeros', () => {
      expect(label(k('2026-01-03'))).toBe('2026年1月3日 周六')
    })

    test('names the weekday of a leap day', () => {
      expect(label(k('2028-02-29'))).toBe('2028年2月29日 周二')
    })
  })
})

describe('today on New York DST days', () => {
  inZone('America/New_York')

  test.each([
    ['01:59 EST before spring-forward', utc(2026, 3, 8, 6, 59), 1, '2026-03-07'],
    ['03:30 EDT right after spring-forward', utc(2026, 3, 8, 7, 30), 3, '2026-03-07'],
    ['04:00 EDT on spring-forward day', utc(2026, 3, 8, 8, 0), 4, '2026-03-08'],
    ['04:30 EDT on spring-forward day', utc(2026, 3, 8, 8, 30), 4, '2026-03-08'],
    ['first 01:30 (EDT) on fall-back day', utc(2026, 11, 1, 5, 30), 1, '2026-10-31'],
    ['second 01:30 (EST) on fall-back day', utc(2026, 11, 1, 6, 30), 1, '2026-10-31'],
    ['03:30 EST on fall-back day', utc(2026, 11, 1, 8, 30), 3, '2026-10-31'],
    ['04:00 EST on fall-back day', utc(2026, 11, 1, 9, 0), 4, '2026-11-01'],
  ] as const)('%s counts wall-clock hours', (_, now, hour, want) => {
    expect(now.getHours()).toBe(hour)
    expect(today(now)).toBe(want)
  })
})

test('dateLib bundles the named exports', () => {
  expect(dateLib).toEqual({ today, shift, parse, label })
})
