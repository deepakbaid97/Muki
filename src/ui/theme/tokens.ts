export interface MukiTheme {
  readonly isDark: boolean;
  readonly colors: {
    readonly bg: string;
    readonly surface: string;
    readonly surfaceElevated: string;
    readonly border: string;
    readonly borderStrong: string;
    readonly textPrimary: string;
    readonly textSecondary: string;
    readonly textMuted: string;
    readonly accent: string;
    readonly accentSoft: string;
    readonly accentText: string;
    readonly success: string;
    readonly successSoft: string;
    readonly warning: string;
    readonly warningSoft: string;
    readonly danger: string;
    readonly dangerSoft: string;
    readonly overlayBackdrop: string;
  };
  readonly radius: {
    readonly sm: number;
    readonly md: number;
    readonly lg: number;
    readonly xl: number;
    readonly pill: number;
  };
  readonly spacing: {
    readonly xs: number;
    readonly sm: number;
    readonly md: number;
    readonly lg: number;
    readonly xl: number;
  };
}

export const LIGHT_THEME: MukiTheme = {
  isDark: false,
  colors: {
    bg: '#F8F7F4',
    surface: '#FFFFFF',
    surfaceElevated: '#F1EEE8',
    border: '#E8E3DA',
    borderStrong: '#D6CFC3',
    textPrimary: '#1C1B18',
    textSecondary: '#5D5952',
    textMuted: '#8F8A81',
    accent: '#2B4454',
    accentSoft: '#EBF0F3',
    accentText: '#FFFFFF',
    success: '#2D6A4F',
    successSoft: '#E8F3EE',
    warning: '#A65D03',
    warningSoft: '#FDF3E3',
    danger: '#B83A2D',
    dangerSoft: '#FBECEB',
    overlayBackdrop: 'rgba(28, 27, 24, 0.34)',
  },
  radius: { sm: 8, md: 14, lg: 20, xl: 28, pill: 999 },
  spacing: { xs: 6, sm: 10, md: 16, lg: 24, xl: 32 },
};

export const DARK_THEME: MukiTheme = {
  isDark: true,
  colors: {
    bg: '#131311',
    surface: '#1C1B19',
    surfaceElevated: '#262421',
    border: '#2D2B27',
    borderStrong: '#3E3B35',
    textPrimary: '#F3F1EC',
    textSecondary: '#ABA69C',
    textMuted: '#78736B',
    accent: '#85A6BA',
    accentSoft: '#222D35',
    accentText: '#111416',
    success: '#68B692',
    successSoft: '#1B2D25',
    warning: '#E4A84B',
    warningSoft: '#302616',
    danger: '#E36B60',
    dangerSoft: '#351D1B',
    overlayBackdrop: 'rgba(0, 0, 0, 0.62)',
  },
  radius: { sm: 8, md: 14, lg: 20, xl: 28, pill: 999 },
  spacing: { xs: 6, sm: 10, md: 16, lg: 24, xl: 32 },
};
