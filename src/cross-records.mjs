const number = value => (Math.abs(value) < 5e-10 ? 0 : value).toFixed(9);

/**
 * Evidence table for a cross-brace reading (original station or B-lock re-inspection).
 * Every signed tension/compression force, the actual load step, the AD issue tag and
 * its nominal overlength, and the measured B lock position are retained as columns.
 */
export function crossBarCsv(context, reading) {
  const { specimenId = 'preview', adTag = '', adOver = 0, station = 'original', bLockX = null } = context ?? {};
  const header = [
    'work_order', 'specimen', 'station', 'ad_tag', 'ad_nominal_over',
    'load_step', 'applied_fx', 'applied_fy', 'b_lock_x',
    'bar', 'a', 'b', 'area', 'nominal_length', 'offset',
    'elongation', 'axial_signed', 'stress_signed',
  ].join(',');
  const rows = reading.bars.map(bar => [
    'cross-brace-bc-plus-ad', specimenId, station, adTag, number(adOver),
    reading.step, number(reading.load?.[0] ?? 0), number(reading.load?.[1] ?? 0),
    bLockX === null || bLockX === undefined ? '' : number(bLockX),
    bar.id, bar.a, bar.b, bar.area, number(bar.length), number(bar.offset ?? 0),
    number(bar.elongation ?? bar.stretch ?? 0), number(bar.axial), number(bar.stress ?? bar.axial / bar.area),
  ].join(','));
  return `${[header, ...rows].join('\n')}\n`;
}
