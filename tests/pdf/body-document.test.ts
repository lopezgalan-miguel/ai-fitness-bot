import { describe, expect, it } from "vitest";
import { openDatabase } from "../../src/storage/db.ts";
import { MeasurementsRepo } from "../../src/storage/repos/measurements-repo.ts";
import { ProfileRepo } from "../../src/storage/repos/profile-repo.ts";
import { compact, pdfPageTexts, pdfText } from "../helpers/pdf-text.ts";
import { pdfService } from "../helpers/team.ts";

const now = () => new Date("2026-01-15T12:00:00Z");
const profile = { sex: "M" as const, birthDate: "1990-06-15", heightCm: 178, weightKg: 80, activityLevel: "moderate" as const };
const setup = (extra = {}) => {
  const db = openDatabase(":memory:");
  new ProfileRepo(db, 1).save({ ...profile, ...extra });
  return { measurements: new MeasurementsRepo(db, 1), service: pdfService(db, 1, { now }) };
};
const textOf = async (service: ReturnType<typeof pdfService>) => compact(pdfText((await service.bodyReport())!.content));

describe("body report", () => {
  it("says the metrics, that the fat is an estimate and the health notice, on one page", async () => {
    const { measurements, service } = setup();
    measurements.save("2026-01-15", { waistCm: 90, hipCm: 100 });
    const file = (await service.bodyReport())!;
    expect(file.name).toBe("informe-corporal-2026-01-15.pdf");
    const text = compact(pdfText(file.content));
    for (const phrase of ["Informe corporal", "25,2", "SOBREPESO", "1743", "2701", "28,1 %", "Estimación", "71,9 %", "0,90", "0,51", "no es un producto sanitario"]) {
      expect(text, phrase).toContain(compact(phrase));
    }
    expect(text).not.toContain("Evolución");
    expect(pdfPageTexts(file.content)).toHaveLength(1);
  });

  it("uses the user's own fat measurement and says so", async () => {
    const { measurements, service } = setup({ bodyFatPct: 18 });
    measurements.save("2026-01-15", { waistCm: 90 });
    const text = await textOf(service);
    expect(text).toContain(compact("Medición tuya"));
    expect(text).not.toContain(compact("Estimación"));
  });

  it("without a recent waist gives what it can and asks for it", async () => {
    const { measurements, service } = setup();
    measurements.save("2025-12-20", { waistCm: 90 });
    const text = await textOf(service);
    expect(text).toContain(compact("Mide tu cintura"));
    expect(text).not.toContain(compact("Grasa corporal estimada"));
  });

  it("adds the evolution from the second date, with the total change", async () => {
    const { measurements, service } = setup();
    measurements.save("2025-12-15", { weightKg: 82, waistCm: 93 });
    measurements.save("2026-01-15", { weightKg: 80, waistCm: 90 });
    const text = await textOf(service);
    for (const phrase of ["Evolución", "82 kg", "93 cm", "Cambio", "-2 kg", "-3 cm"]) expect(text, phrase).toContain(compact(phrase));
  });

  it("gives nothing without the data of the profile", async () => {
    const { service } = setup({ heightCm: undefined });
    expect(await service.bodyReport()).toBeNull();
  });
});
