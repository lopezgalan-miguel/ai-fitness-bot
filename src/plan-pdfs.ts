import type { OutgoingDocument } from "./channels/channel.ts";
import type { Logger } from "./logger.ts";
import type { PdfService } from "./pdf/service.ts";
import type { DocumentTrigger } from "./storage/repos/documents-repo.ts";

/** The PDFs of some plans, and the plans whose PDF failed: logged, never fatal to the reply. */
export const createPlanPdfs = ({ pdfs, logger }: { pdfs: PdfService; logger: Logger }) =>
  async function plansPdfs<P extends { id: number }>(plans: P[], trigger: DocumentTrigger) {
    const documents: OutgoingDocument[] = [];
    const failed: P[] = [];
    for (const plan of plans) {
      try {
        const file = await pdfs.forPlan(plan.id, trigger);
        documents.push({ name: file.name, content: file.content });
      } catch (error) {
        logger.error("pdf_failed", {
          trigger,
          planId: plan.id,
          error: error instanceof Error ? error.name : typeof error,
          detail: error instanceof Error ? error.message : undefined,
        });
        failed.push(plan);
      }
    }
    return { documents, failed };
  };
