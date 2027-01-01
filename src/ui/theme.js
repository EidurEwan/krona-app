// Cool mint paper, deep teal ink, and rust for the wallet and for anything that needs attention.
export const color = {
  page: '#EEF3F3',
  card: '#FFFFFF',
  ink: '#10292B',
  ink2: '#566C6E',
  ink3: '#94A6A7',
  line: '#DFE8E8',
  field: '#E7EEEE',
  // Controls that sit on the page (tab switchers, arrows): a step darker than it, so they read as things to press.
  control: '#DAE4E4',
  accent: '#14666B',
  accentDeep: '#0D4A52',
  accentSoft: '#CBE2DF',
  good: '#14666B',
  warn: '#A8501A',
  bad: '#A8381A',
  rust: '#A5431B',
  rustDeep: '#6F2A10',
  peach: '#FDE6E0',
  cream: '#FDF3E6',
};

export const spendingColor = '#C2602B';
export const netColor = color.ink;
// Slices of a chart, in order: teal, rust, sage, ochre, plum, blue, brick, slate, rose.
export const palette = ['#14666B', '#C2602B', '#5E8C6A', '#D9A441', '#7A5C99', '#3E7CB1', '#A8381A', '#8FA3A6', '#B5838D'];

export const softShadow = { boxShadow: '0px 2px 8px rgba(16, 41, 43, 0.07)' };
// Lifts cards just off the page. Kept faint: when every card casts a big shadow, nothing stands out.
export const cardShadow = { boxShadow: '0px 6px 16px rgba(16, 41, 43, 0.06), 0px 1px 3px rgba(16, 41, 43, 0.05)' };

// Every gap and padding comes from this scale, so screens line up with each other.
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 28 };

// Poppins, one file per weight: custom fonts ignore fontWeight on Android, so styles name the face.
export const fonts = { w400: 'Poppins_400Regular', w500: 'Poppins_500Medium', w600: 'Poppins_600SemiBold', w700: 'Poppins_700Bold' };

// Amounts are the loudest thing on a row; labels sit quietly under or beside them.
const nums = { fontVariant: ['tabular-nums'], color: color.ink };
export const type = {
  screenTitle: { fontFamily: fonts.w700, fontSize: 28, letterSpacing: -0.8, color: color.ink },
  cardTitle: { fontFamily: fonts.w700, fontSize: 17.5, letterSpacing: -0.4, color: color.ink },
  figure: { ...nums, fontFamily: fonts.w600, fontSize: 20, letterSpacing: -0.6 },
  stat: { ...nums, fontFamily: fonts.w600, fontSize: 17, letterSpacing: -0.4 },
  // The one figure a row of stats is about, such as what's left.
  statKey: { ...nums, fontFamily: fonts.w700, fontSize: 20, letterSpacing: -0.7 },
  amount: { ...nums, fontFamily: fonts.w600, fontSize: 15.5, letterSpacing: -0.2 },
  rowTitle: { fontFamily: fonts.w500, fontSize: 15, color: color.ink },
  label: { fontFamily: fonts.w500, fontSize: 13, color: color.ink2 },
  muted: { fontFamily: fonts.w400, fontSize: 13, color: color.ink2, lineHeight: 19 },
  body: { fontFamily: fonts.w400, fontSize: 14.5, color: color.ink, lineHeight: 22 },
};
