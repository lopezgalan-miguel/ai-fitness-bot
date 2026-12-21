import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_PDF_THEME, loadPdfConfig } from "../../src/pdf/config.ts";

const dir = () => mkdtempSync(join(tmpdir(), "pdf-config-"));
const write = (folder: string, name: string, content: string) => {
  const path = join(folder, name);
  writeFileSync(path, content);
  return path;
};

describe("loadPdfConfig", () => {
  it("uses the neutral defaults, without a brand, when config/pdf.json does not exist", () => {
    const result = loadPdfConfig(join(dir(), "pdf.json"));
    expect(result).toEqual({ ok: true, source: "default", theme: DEFAULT_PDF_THEME });
    expect(DEFAULT_PDF_THEME.brandName).toBeNull();
    expect(DEFAULT_PDF_THEME.logoPath).toBeNull();
  });

  it("reads a valid file: brand, subtitle, a logo next to it and some colors over the defaults", () => {
    const folder = dir();
    write(folder, "logo.png", "png");
    const path = write(
      folder,
      "pdf.json",
      JSON.stringify({ brandName: "Estudio Ficticio", subtitle: "Preparación física", logoPath: "logo.png", colors: { primary: "#123456" } }),
    );
    const result = loadPdfConfig(path);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.source).toBe("file");
    expect(result.theme.brandName).toBe("Estudio Ficticio");
    expect(result.theme.subtitle).toBe("Preparación física");
    expect(result.theme.logoPath).toBe(join(folder, "logo.png"));
    expect(result.theme.colors.primary).toBe("#123456");
    expect(result.theme.colors.text).toBe(DEFAULT_PDF_THEME.colors.text);
  });

  it("the template in the repository is valid and has no brand", () => {
    const template = fileURLToPath(new URL("../../config/pdf.example.json", import.meta.url));
    expect(loadPdfConfig(template)).toEqual({ ok: true, source: "file", theme: DEFAULT_PDF_THEME });
  });

  it("rejects an invalid file with a clear error that names the field", () => {
    const folder = dir();
    const badColor = loadPdfConfig(write(folder, "pdf.json", JSON.stringify({ colors: { primary: "verde" } })));
    expect(badColor).toEqual({ ok: false, reason: "invalid", detail: expect.stringContaining("colors.primary") });
    expect(!badColor.ok && badColor.detail).toContain("#");

    const unknownField = loadPdfConfig(write(folder, "pdf.json", JSON.stringify({ brand: "x" })));
    expect(unknownField.ok).toBe(false);

    const notJson = loadPdfConfig(write(folder, "pdf.json", "{ no es json"));
    expect(notJson).toEqual({ ok: false, reason: "invalid", detail: expect.stringContaining("JSON no válido") });
  });

  it("rejects a logo that does not exist or is not PNG or JPEG", () => {
    const folder = dir();
    const missing = loadPdfConfig(write(folder, "pdf.json", JSON.stringify({ logoPath: "no-existe.png" })));
    expect(missing).toEqual({ ok: false, reason: "invalid", detail: expect.stringContaining("no-existe.png") });
    write(folder, "logo.svg", "<svg/>");
    const svg = loadPdfConfig(write(folder, "pdf.json", JSON.stringify({ logoPath: "logo.svg" })));
    expect(svg).toEqual({ ok: false, reason: "invalid", detail: expect.stringContaining("PNG o JPEG") });
  });
});
