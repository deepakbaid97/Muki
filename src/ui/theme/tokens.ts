import { Platform } from 'react-native';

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
    readonly terracotta: string;
    readonly terracottaSoft: string;
    readonly success: string;
    readonly successSoft: string;
    readonly warning: string;
    readonly warningSoft: string;
    readonly danger: string;
    readonly dangerSoft: string;
    readonly overlayBackdrop: string;
  };
  readonly fonts: {
    readonly serifRegular: string;
    readonly serifMedium: string;
    readonly serifSemiBold: string;
    readonly sansRegular: string;
    readonly sansMedium: string;
    readonly sansSemiBold: string;
    readonly sansBold: string;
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

const FONTS: MukiTheme['fonts'] = {
  serifRegular: 'Newsreader_400Regular',
  serifMedium: 'Newsreader_500Medium',
  serifSemiBold: 'Newsreader_600SemiBold',
  sansRegular: 'PlusJakartaSans_400Regular',
  sansMedium: 'PlusJakartaSans_500Medium',
  sansSemiBold: 'PlusJakartaSans_600SemiBold',
  sansBold: 'PlusJakartaSans_700Bold',
};

export const LIGHT_THEME: MukiTheme = {
  isDark: false,
  colors: {
    bg: '#F7F5F0',
    surface: '#FFFFFF',
    surfaceElevated: '#EFECE5',
    border: '#ECE8E1',
    borderStrong: '#D6CFC4',
    textPrimary: '#191816',
    textSecondary: '#736E66',
    textMuted: '#9B958C',
    accent: '#234C5A',
    accentSoft: '#E9F0F3',
    accentText: '#FFFFFF',
    terracotta: '#C8643B',
    terracottaSoft: '#FBF0EA',
    success: '#2F6F55',
    successSoft: '#E6F5EE',
    warning: '#B55B24',
    warningSoft: '#FDF1E8',
    danger: '#B83A2D',
    dangerSoft: '#FBECEB',
    overlayBackdrop: 'rgba(25, 24, 22, 0.36)',
  },
  fonts: FONTS,
  radius: { sm: 10, md: 16, lg: 22, xl: 28, pill: 999 },
  spacing: { xs: 6, sm: 10, md: 16, lg: 24, xl: 32 },
};

export const DARK_THEME: MukiTheme = {
  isDark: true,
  colors: {
    bg: '#121210',
    surface: '#1C1B19',
    surfaceElevated: '#262420',
    border: '#2D2B27',
    borderStrong: '#3F3C36',
    textPrimary: '#F3F1EC',
    textSecondary: '#A8A39A',
    textMuted: '#757068',
    accent: '#7BA8B8',
    accentSoft: '#1E2C32',
    accentText: '#111517',
    terracotta: '#E2845E',
    terracottaSoft: '#332119',
    success: '#6BC19B',
    successSoft: '#192D24',
    warning: '#E59A63',
    warningSoft: '#312317',
    danger: '#E36B60',
    dangerSoft: '#351D1B',
    overlayBackdrop: 'rgba(0, 0, 0, 0.64)',
  },
  fonts: FONTS,
  radius: { sm: 10, md: 16, lg: 22, xl: 28, pill: 999 },
  spacing: { xs: 6, sm: 10, md: 16, lg: 24, xl: 32 },
};

export const CARD_SHADOW = Platform.select({
  ios: {
    shadowColor: '#191816',
    shadowOpacity: 0.04,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
  },
  android: {
    elevation: 2,
  },
  default: {
    shadowColor: '#191816',
    shadowOpacity: 0.05,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 4 },
  },
});
