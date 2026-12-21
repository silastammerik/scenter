/**
 * Processamento de anexos de chamados: validação de tipo, compressão de
 * imagem (sharp) e normalização de nome/extensão. PDFs passam direto (já
 * costumam vir comprimidos); imagens são redimensionadas + re-encodadas.
 */
import sharp from 'sharp';

/** Tipos aceitos: imagens + PDF. (text/* foi removido a pedido.) */
export const ALLOWED_CONTENT_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'application/pdf',
]);

/** Lado maior alvo pra imagens — acima disso, redimensiona (sem ampliar). */
const MAX_IMAGE_DIMENSION = 2000;

const EXT_BY_TYPE: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

export function extForContentType(contentType: string): string {
  return EXT_BY_TYPE[contentType] ?? 'bin';
}

export interface ProcessedAttachment {
  buffer: Buffer;
  contentType: string;
  ext: string;
}

/**
 * Comprime imagens (mantendo o formato) e passa PDF/GIF direto. Nunca
 * devolve um buffer MAIOR que o original — se a re-compressão crescer (img
 * já otimizada), mantém o original.
 */
export async function processAttachment(
  buffer: Buffer,
  contentType: string,
): Promise<ProcessedAttachment> {
  const ext = extForContentType(contentType);

  // PDF e GIF (possivelmente animado) passam sem mexer.
  if (contentType === 'application/pdf' || contentType === 'image/gif') {
    return { buffer, contentType, ext };
  }

  try {
    // `rotate()` aplica a orientação EXIF antes de descartar o metadado.
    const base = sharp(buffer, { failOn: 'none' }).rotate();
    const meta = await base.metadata();
    const tooBig =
      (meta.width ?? 0) > MAX_IMAGE_DIMENSION || (meta.height ?? 0) > MAX_IMAGE_DIMENSION;
    const sized = tooBig
      ? base.resize(MAX_IMAGE_DIMENSION, MAX_IMAGE_DIMENSION, {
          fit: 'inside',
          withoutEnlargement: true,
        })
      : base;

    let out: Buffer;
    if (contentType === 'image/png') {
      out = await sized.png({ compressionLevel: 9, palette: true }).toBuffer();
    } else if (contentType === 'image/webp') {
      out = await sized.webp({ quality: 80 }).toBuffer();
    } else {
      // image/jpeg (e fallback)
      out = await sized.jpeg({ quality: 80, mozjpeg: true }).toBuffer();
    }

    // Só usa a versão comprimida se realmente ficou menor.
    if (out.length < buffer.length) return { buffer: out, contentType, ext };
    return { buffer, contentType, ext };
  } catch {
    // Se o sharp falhar (arquivo corrompido etc.), sobe o original.
    return { buffer, contentType, ext };
  }
}
