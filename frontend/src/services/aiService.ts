import {
  sophieService,
  type SophieResponse as AiResponse,
  type AnalyzePtData,
  type GenerateChecklistPayload,
  type ImageRiskAnalysis,
  type SophieConversationMessage,
} from './sophieService';

export type { AiResponse, AnalyzePtData, GenerateChecklistPayload, ImageRiskAnalysis };

export const aiService = {
  chat: async (
    message: string,
    options?: {
      conversationHistory?: SophieConversationMessage[];
      signal?: AbortSignal;
    },
  ) =>
    sophieService.chat(
      message,
      options?.conversationHistory || [],
      { signal: options?.signal },
    ),

  getInsights: sophieService.getInsights,
  analyzeApr: sophieService.analyzeApr,
  analyzePt: sophieService.analyzePt,
  analyzeChecklist: sophieService.analyzeChecklist,
  generateChecklist: sophieService.generateChecklist,
  generateDds: sophieService.generateDds,
  createChecklist: sophieService.createChecklist,
  createDds: sophieService.createDds,
  createNonConformity: sophieService.createNonConformity,
  queueMonthlyReport: sophieService.queueMonthlyReport,
  analyzeImageRisk: sophieService.analyzeImageRisk,
};
