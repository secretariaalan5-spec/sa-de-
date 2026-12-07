import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const DEFAULT_CATEGORY_HEX = '#6366f1';

function normalizeHex(hex: string): string {
  const clean = (hex ?? '').trim();
  if (/^#[0-9a-f]{6}$/i.test(clean)) return clean.toLowerCase();
  const short = clean.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i);
  if (short) {
    return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toLowerCase();
  }
  return DEFAULT_CATEGORY_HEX;
}

/**
 * Garante contraste legível sobre fundo claro para cores de categoria claras,
 * preservando o matiz original.
 */
export function getReadableCategoryColor(hex: string): string {
  const normalized = normalizeHex(hex);
  const r = parseInt(normalized.slice(1, 3), 16);
  const g = parseInt(normalized.slice(3, 5), 16);
  const b = parseInt(normalized.slice(5, 7), 16);
  const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

  if (luma <= 0.52) return normalized;

  const factor = 0.38 / luma;
  const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v * factor)));
  const toHex = (v: number) => v.toString(16).padStart(2, '0');
  return `#${toHex(clampByte(r))}${toHex(clampByte(g))}${toHex(clampByte(b))}`;
}

/**
 * Estilo de chip para exibição de nomes por categoria em calendários.
 */
export function getCategoryChipStyle(hex: string): {
  backgroundColor: string;
  color: string;
  borderLeft: string;
} {
  const normalized = normalizeHex(hex);
  return {
    backgroundColor: `${normalized}20`,
    color: getReadableCategoryColor(normalized),
    borderLeft: `2px solid ${normalized}`,
  };
}

/**
 * Normaliza texto para busca e comparação de nomes:
 * remove acentos/diacríticos, converte para minúsculas e colapsa espaços múltiplos.
 */
export function normalizeSearchText(text: string | null | undefined): string {
  if (!text) return '';
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Pontua a correspondência de uma consulta contra campos de um profissional (0 = não bate).
 * Aceita múltiplas palavras fora de ordem, ignora acentos/espaços extras e compara dígitos de telefone.
 */
export function scoreSearchQuery(
  query: string,
  primaryName: string,
  extraFields: (string | null | undefined)[] = []
): number {
  const normQuery = normalizeSearchText(query);
  if (!normQuery) return 1;

  const tokens = normQuery.split(' ').filter(Boolean);
  const normName = normalizeSearchText(primaryName);
  const digits = extraFields
    .map((f) => (f ?? '').replace(/\D/g, ''))
    .filter((d) => d.length >= 4)
    .join(' ');
  const fullHaystack = [
    normName,
    ...extraFields.map((f) => normalizeSearchText(f)),
    digits,
  ]
    .filter(Boolean)
    .join(' ');

  for (const token of tokens) {
    const tokenDigits = token.replace(/\D/g, '');
    const matchedText = fullHaystack.includes(token);
    const matchedDigits = tokenDigits.length >= 3 && digits.includes(tokenDigits);
    if (!matchedText && !matchedDigits) {
      return 0;
    }
  }

  // Prioriza quem começa exatamente com o texto buscado, depois quem contém no nome principal
  if (normName === normQuery) return 4;
  if (normName.startsWith(normQuery)) return 3;
  if (tokens.every((t) => normName.includes(t))) return 2;
  return 1;
}

/**
 * Verifica se todos os termos da busca batem com o nome ou campos auxiliares (sem acentos).
 */
export function matchesSearchQuery(
  query: string,
  primaryName: string,
  extraFields: (string | null | undefined)[] = []
): boolean {
  return scoreSearchQuery(query, primaryName, extraFields) > 0;
}


