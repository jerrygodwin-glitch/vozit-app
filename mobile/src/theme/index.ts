export const colors = {
  orange: '#FE3D07',
  blue: '#0a8fe8',
  deepBlue: '#0a3ff1',
  bone: '#f0e8d8',
  white: '#FFFFFF',
  dark: '#1a1a1a',
  gray: '#999999',
  lightBorder: '#e8e0d0',
  success: '#22c55e',
} as const;

export const fonts = {
  heading: 'SpaceGrotesk_700Bold',
  headingMedium: 'SpaceGrotesk_600SemiBold',
  body: 'Inter_400Regular',
  bodyMedium: 'Inter_500Medium',
  bodySemiBold: 'Inter_600SemiBold',
  bodyBold: 'Inter_700Bold',
} as const;

export const theme = { colors, fonts };
export default theme;
