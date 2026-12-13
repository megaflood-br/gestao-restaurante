export interface BrandColorScale {
  50: string;
  100: string;
  200: string;
  300: string;
  400: string;
  500: string;
  600: string;
  700: string;
  800: string;
  900: string;
  950: string;
}

export const DEFAULT_BRAND_PRIMARY = '#d93818';
export const DEFAULT_BRAND_SECONDARY = '#0f766e';

export const BRAND_COLOR_PRESETS: Array<{
  name: string;
  primary: string;
  secondary: string;
}> = [
  { name: 'Brasa Gastroo', primary: '#d93818', secondary: '#0f766e' },
  { name: 'Esmeralda Gourmet', primary: '#059669', secondary: '#0f172a' },
  { name: 'Índigo Executivo', primary: '#4f46e5', secondary: '#0ea5e9' },
  { name: 'Âmbar Bistrô', primary: '#d97706', secondary: '#7c2d12' },
  { name: 'Vinho Reserva', primary: '#be123c', secondary: '#1e293b' },
  { name: 'Oceano Moderno', primary: '#0284c7', secondary: '#0f766e' },
  { name: 'Grafite Premium', primary: '#1e293b', secondary: '#d97706' },
];

export function isValidHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.trim());
}

export function sanitizeHexColor(value: unknown, fallback: string): string {
  if (isValidHexColor(value)) {
    return value.trim().toLowerCase();
  }
  return fallback;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return [r, g, b];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
  );
}

function mixRgb(
  base: [number, number, number],
  target: [number, number, number],
  weight: number,
): string {
  return rgbToHex(
    base[0] * (1 - weight) + target[0] * weight,
    base[1] * (1 - weight) + target[1] * weight,
    base[2] * (1 - weight) + target[2] * weight,
  );
}

/**
 * Generates a balanced 50-950 Tailwind brand scale centered on the chosen
 * primary hex color at shade 600 (primary buttons & active highlights).
 */
export function generateBrandColorScale(hexInput: string): BrandColorScale {
  const safeHex = sanitizeHexColor(hexInput, DEFAULT_BRAND_PRIMARY);
  const base = hexToRgb(safeHex);
  const white: [number, number, number] = [255, 255, 255];
  const black: [number, number, number] = [12, 13, 17];

  return {
    50: mixRgb(base, white, 0.93),
    100: mixRgb(base, white, 0.85),
    200: mixRgb(base, white, 0.7),
    300: mixRgb(base, white, 0.48),
    400: mixRgb(base, white, 0.24),
    500: mixRgb(base, white, 0.1),
    600: safeHex,
    700: mixRgb(base, black, 0.16),
    800: mixRgb(base, black, 0.32),
    900: mixRgb(base, black, 0.5),
    950: mixRgb(base, black, 0.68),
  };
}

export function buildBrandCssVariables(
  primaryHex: string,
  secondaryHex: string = DEFAULT_BRAND_SECONDARY,
): Record<string, string> {
  const scale = generateBrandColorScale(primaryHex);
  const secondary = sanitizeHexColor(secondaryHex, DEFAULT_BRAND_SECONDARY);
  const secRgb = hexToRgb(secondary);
  const white: [number, number, number] = [255, 255, 255];
  const black: [number, number, number] = [12, 13, 17];

  return {
    '--color-brand-50': scale[50],
    '--color-brand-100': scale[100],
    '--color-brand-200': scale[200],
    '--color-brand-300': scale[300],
    '--color-brand-400': scale[400],
    '--color-brand-500': scale[500],
    '--color-brand-600': scale[600],
    '--color-brand-700': scale[700],
    '--color-brand-800': scale[800],
    '--color-brand-900': scale[900],
    '--color-brand-950': scale[950],
    '--color-accent-50': mixRgb(secRgb, white, 0.92),
    '--color-accent-100': mixRgb(secRgb, white, 0.82),
    '--color-accent-500': mixRgb(secRgb, white, 0.1),
    '--color-accent-600': secondary,
    '--color-accent-700': mixRgb(secRgb, black, 0.16),
  };
}

export function buildBrandCssString(
  primaryHex: string,
  secondaryHex: string = DEFAULT_BRAND_SECONDARY,
): string {
  const vars = buildBrandCssVariables(primaryHex, secondaryHex);
  const declarations = Object.entries(vars)
    .map(([k, v]) => `${k}: ${v};`)
    .join(' ');
  return `:root { ${declarations} }`;
}
