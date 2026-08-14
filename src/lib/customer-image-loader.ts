import type { ImageLoaderProps } from "next/image";

const CUSTOMER_IMAGE_WIDTHS = [640, 1080, 1600, 1920] as const;

export function customerImageLoader({
  src,
  width,
}: ImageLoaderProps): string {
  const match = src.match(/^\/images\/([^/]+)\.jpg$/);
  if (!match) return src;
  const selectedWidth =
    CUSTOMER_IMAGE_WIDTHS.find((candidate) => candidate >= width) ?? 1920;
  return `/images/optimized/${match[1]}-${selectedWidth}.webp`;
}
