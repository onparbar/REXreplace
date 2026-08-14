import { describe, expect, it } from "vitest";
import { customerImageLoader } from "@/lib/customer-image-loader";

describe("customer image loader", () => {
  it("selects a pre-compressed responsive image without upscaling forever", () => {
    expect(
      customerImageLoader({
        src: "/images/ocean-room.jpg",
        width: 500,
        quality: 75,
      }),
    ).toBe("/images/optimized/ocean-room-640.webp");
    expect(
      customerImageLoader({
        src: "/images/ocean-room.jpg",
        width: 900,
        quality: 75,
      }),
    ).toBe("/images/optimized/ocean-room-1080.webp");
    expect(
      customerImageLoader({
        src: "/images/ocean-room.jpg",
        width: 3_840,
        quality: 75,
      }),
    ).toBe("/images/optimized/ocean-room-1920.webp");
  });

  it("leaves non-room assets on their original URL", () => {
    expect(
      customerImageLoader({
        src: "/images/on-par-logo.png",
        width: 640,
        quality: 75,
      }),
    ).toBe("/images/on-par-logo.png");
  });
});
