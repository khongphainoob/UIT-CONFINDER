export const FIELD_LABELS = {
  AI: 'AI — Trí tuệ nhân tạo',
  CG: 'CG — Đồ họa và đa phương tiện',
  CT: 'CT — Lý thuyết máy tính',
  DB: 'DB — Cơ sở dữ liệu',
  DS: 'DS — Kiến trúc và hệ phân tán',
  HI: 'HI — Tương tác người–máy',
  MX: 'MX — Liên ngành và lĩnh vực mới',
  NW: 'NW — Mạng máy tính',
  SC: 'SC — An toàn hệ thống và mạng',
  SE: 'SE — Kỹ thuật phần mềm',
};

const COUNTRY_NAMES = new Intl.DisplayNames(['vi'], { type: 'region', style: 'short' });
export const countryName = (code) => { try { return COUNTRY_NAMES.of(code) ?? code; } catch { return code; } };
