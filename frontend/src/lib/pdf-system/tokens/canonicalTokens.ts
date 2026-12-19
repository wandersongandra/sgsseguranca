import { pdfColors, type PdfColors } from "./pdfColors";
import { pdfSpacing, type PdfSpacingScale } from "./pdfSpacing";
import { pdfTypography, type PdfTypographyScale } from "./pdfTypography";
import type { PdfRgb } from "./visualTokens";

function rgbToHex(rgb: PdfRgb): string {
  return (
    "#" +
    rgb
      .map((channel) => channel.toString(16).padStart(2, "0").toUpperCase())
      .join("")
  );
}

export type CanonicalPdfColorToken = {
  rgb: PdfRgb;
  hex: string;
};

export type CanonicalPdfTokens = {
  accentKey: "industrialBlue";
  accentHex: string;
  accentRgb: PdfRgb;
  colors: Record<keyof PdfColors, CanonicalPdfColorToken>;
  typography: PdfTypographyScale & {
    htmlFontFamily: string;
    htmlMonoFontFamily: string;
    jsPdfFontFamily: "helvetica";
    minBodyPt: number;
    minVerificationUrlPt: number;
    maxSizesPerDocument: number;
  };
  spacing: PdfSpacingScale & {
    minPageMarginMm: number;
    maxBorderRadiusPx: number;
    ruleWidthMinPt: number;
    ruleWidthMaxPt: number;
  };
  logo: {
    maxHeightMm: number;
    maxWidthMm: number;
  };
  variants: {
    A: "sobrio";
    B: "sgs-forte";
  };
};

export const CANONICAL_PDF_TOKENS: CanonicalPdfTokens = {
  accentKey: "industrialBlue",
  accentHex: rgbToHex(pdfColors.industrialBlue),
  accentRgb: [...pdfColors.industrialBlue] as PdfRgb,
  colors: {
    documentInk: {
      rgb: [...pdfColors.documentInk] as PdfRgb,
      hex: rgbToHex(pdfColors.documentInk),
    },
    documentNavy: {
      rgb: [...pdfColors.documentNavy] as PdfRgb,
      hex: rgbToHex(pdfColors.documentNavy),
    },
    industrialBlue: {
      rgb: [...pdfColors.industrialBlue] as PdfRgb,
      hex: rgbToHex(pdfColors.industrialBlue),
    },
    safetyTeal: {
      rgb: [...pdfColors.safetyTeal] as PdfRgb,
      hex: rgbToHex(pdfColors.safetyTeal),
    },
    success: {
      rgb: [...pdfColors.success] as PdfRgb,
      hex: rgbToHex(pdfColors.success),
    },
    warning: {
      rgb: [...pdfColors.warning] as PdfRgb,
      hex: rgbToHex(pdfColors.warning),
    },
    danger: {
      rgb: [...pdfColors.danger] as PdfRgb,
      hex: rgbToHex(pdfColors.danger),
    },
    surface: {
      rgb: [...pdfColors.surface] as PdfRgb,
      hex: rgbToHex(pdfColors.surface),
    },
    surfaceStrong: {
      rgb: [...pdfColors.surfaceStrong] as PdfRgb,
      hex: rgbToHex(pdfColors.surfaceStrong),
    },
    border: {
      rgb: [...pdfColors.border] as PdfRgb,
      hex: rgbToHex(pdfColors.border),
    },
    muted: {
      rgb: [...pdfColors.muted] as PdfRgb,
      hex: rgbToHex(pdfColors.muted),
    },
    white: {
      rgb: [...pdfColors.white] as PdfRgb,
      hex: rgbToHex(pdfColors.white),
    },
  },
  typography: {
    ...pdfTypography,
    htmlFontFamily: '"Liberation Sans", "DejaVu Sans", sans-serif',
    htmlMonoFontFamily: '"Liberation Mono", "DejaVu Sans Mono", monospace',
    jsPdfFontFamily: "helvetica",
    minBodyPt: 7,
    minVerificationUrlPt: 6.5,
    maxSizesPerDocument: 5,
  },
  spacing: {
    ...pdfSpacing,
    minPageMarginMm: 12,
    maxBorderRadiusPx: 2,
    ruleWidthMinPt: 0.5,
    ruleWidthMaxPt: 0.75,
  },
  logo: {
    maxHeightMm: 14,
    maxWidthMm: 45,
  },
  variants: {
    A: "sobrio",
    B: "sgs-forte",
  },
};
