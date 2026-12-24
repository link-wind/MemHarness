import type {
  AddMemory, EditMemory, MemoryItems, SavedMemory, ForgetResult, ForgottenMemory, RestoreResult,
  AutomationRuleRecord, MemoryCandidateRecord, MemoryVersionCompareResponse,
  ModuleIndexResponse,
} from "./types";
import type {
  AttachmentModel, CodePreviewResponse, CompileContextRequest, CompiledContextResponse,
  CorpusSearchHit, CreateAutomationRuleRequest,
  UpdateAutomationRuleRequest, NodeModel, ResolvedSourceRef, ValidateCompositionRequest,
  ValidateCompositionResponse, WorkspaceArtifactItem,
} from "./types";
import { type Transport } from "./transport";

export function memoryApi(http: Transport) {
  function artifactRawPath(uri: string): string {
    const cleaned = uri.replace(/^artifacts\//, "");
    return `/api/artifacts/raw/${cleaned.split("/").map(encodeURIComponent).join("/")}`;
  }

  function artifactRawUrl(uri: string): string {
    const isImage = /\.(png|jpe?g|webp|gif|bmp|ico|svg)$/i.test(uri);
    const q = isImage && http.conn.token ? `?token=${encodeURIComponent(http.conn.token)}` : "";
    return `${http.conn.baseUrl}${artifactRawPath(uri)}${q}`;
  }

  async function fetchArtifactText(uri: string): Promise<string> {
    return (await http.fetchResponse(artifactRawPath(uri))).text();
  }

  async function fetchArtifactBlob(uri: string): Promise<Blob> {
    return (await http.fetchResponse(artifactRawPath(uri))).blob();
  }

  function listArtifacts(): Promise<WorkspaceArtifactItem[]> {
    return http.request("/api/artifacts");
  }

  async function uploadArtifact(file: File): Promise<
    WorkspaceArtifactItem & { title: string; sha256: string }
  > {
    const form = new FormData();
    form.append("file", file);
    const res = await http.fetchResponse("/api/artifacts/upload", {
      method: "POST",
      body: form,
    });
    return (await res.json()) as WorkspaceArtifactItem & { title: string; sha256: string };
  }

  function attachNodeArtifact(
    canvasId: string,
    nodeId: string,
    expectedRev: number,
    attachment: Omit<AttachmentModel, "id"> & { id?: string }
  ): Promise<{ node: NodeModel; attachment: AttachmentModel; working_rev: number }> {
    return http.request(
      `/api/canvases/${encodeURIComponent(canvasId)}/nodes/${encodeURIComponent(nodeId)}/attachments`,
      {
        method: "POST",
        body: JSON.stringify({ expected_rev: expectedRev, attachment }),
      }
    );
  }

  function detachNodeArtifact(
    canvasId: string,
    nodeId: string,
    attachmentId: string,
    expectedRev: number
  ): Promise<{ node: NodeModel; working_rev: number }> {
    return http.request(
      `/api/canvases/${encodeURIComponent(canvasId)}/nodes/${encodeURIComponent(nodeId)}/attachments/${encodeURIComponent(attachmentId)}?expected_rev=${encodeURIComponent(String(expectedRev))}`,
      { method: "DELETE" }
    );
  }

  function previewCodeAttachment(payload: {
    uri: string;
    line_start?: number | null;
    line_end?: number | null;
    expected_sha256?: string | null;
  }): Promise<CodePreviewResponse> {
    return http.request("/api/attachments/code-preview", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  function searchCorpus(query: string, limit = 10): Promise<{ hits: CorpusSearchHit[] }> {
    return http.request("/api/corpus/search", {
      method: "POST",
      body: JSON.stringify({ query, limit }),
    });
  }

  function resolveSourceRef(sourceRef: string): Promise<ResolvedSourceRef> {
    return http.request(`/api/corpus/resolve?source_ref=${encodeURIComponent(sourceRef)}`);
  }

  async function fetchCorpusDocument(docId: string): Promise<Blob> {
    const res = await http.fetchResponse(`/api/corpus/documents/${encodeURIComponent(docId)}/file`);
    return res.blob();
  }

  function getCanvasModules(canvasId: string): Promise<ModuleIndexResponse> {
    return http.request(`/api/canvases/${encodeURIComponent(canvasId)}/modules`);
  }

  function refreshCanvasModules(canvasId: string): Promise<ModuleIndexResponse> {
    return http.request(`/api/canvases/${encodeURIComponent(canvasId)}/modules/refresh`, {
      method: "POST",
    });
  }

  function compareMemoryVersion(
    canvasId: string,
    nodeId: string,
    opts?: { snapshotVersion?: number; attemptId?: string },
  ): Promise<MemoryVersionCompareResponse> {
    const q = new URLSearchParams({ node_id: nodeId });
    if (opts?.snapshotVersion !== undefined) q.set("snapshot_version", String(opts.snapshotVersion));
    if (opts?.attemptId) q.set("attempt_id", opts.attemptId);
    return http.request(`/api/canvases/${encodeURIComponent(canvasId)}/memory-version-compare?${q}`);
  }

  function generateMemoryCandidates(
    taskId: string,
    items?: Array<Record<string, unknown>>,
  ): Promise<MemoryCandidateRecord[]> {
    return http.request(`/api/tasks/${encodeURIComponent(taskId)}/memory-candidates/generate`, {
      method: "POST",
      body: JSON.stringify(items ? { items } : {}),
    });
  }

  function listMemoryCandidates(canvasId: string, taskId?: string): Promise<MemoryCandidateRecord[]> {
    const q = taskId ? `?task_id=${encodeURIComponent(taskId)}` : "";
    return http.request(`/api/canvases/${encodeURIComponent(canvasId)}/memory-candidates${q}`);
  }

  function reviewMemoryCandidate(
    canvasId: string,
    candidateId: string,
    body: ({ action: "accept" | "reject" | "defer" | "edit" } | { decision: "accept" | "reject" }) & {
      expected_rev: number;
      expected_target_hash?: string | null;
      update_decision_id?: string;
      title?: string;
      content?: string;
      kind?: MemoryCandidateRecord["kind"];
      applicable_modules?: string[];
    },
  ): Promise<{ candidate: MemoryCandidateRecord; working_rev: number; snapshot_version?: number }> {
    return http.request(
      `/api/canvases/${encodeURIComponent(canvasId)}/memory-candidates/${encodeURIComponent(candidateId)}/review`,
      { method: "POST", body: JSON.stringify(body) },
    );
  }

  function compileCanvasContext(
    canvasId: string,
    payload: CompileContextRequest
  ): Promise<CompiledContextResponse> {
    return http.request(`/api/canvases/${encodeURIComponent(canvasId)}/compile`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  function validateCanvasComposition(
    canvasId: string,
    payload: ValidateCompositionRequest = {}
  ): Promise<ValidateCompositionResponse> {
    return http.request(`/api/canvases/${encodeURIComponent(canvasId)}/validate-composition`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  function listAutomationRules(canvasId: string): Promise<AutomationRuleRecord[]> {
    return http.request(`/api/canvases/${encodeURIComponent(canvasId)}/automation-rules`);
  }

  function createAutomationRule(
    canvasId: string,
    body: CreateAutomationRuleRequest
  ): Promise<AutomationRuleRecord> {
    return http.request(`/api/canvases/${encodeURIComponent(canvasId)}/automation-rules`, {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  function updateAutomationRule(
    ruleId: string,
    body: UpdateAutomationRuleRequest
  ): Promise<AutomationRuleRecord> {
    return http.request(`/api/automation-rules/${encodeURIComponent(ruleId)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
  }

  const memory = (cid: string) => `/api/canvases/${encodeURIComponent(cid)}/memory`;
  return {
    listMemoryItems(cid: string): Promise<MemoryItems> {
      return http.request(memory(cid) + "/items");
    },
    addMemoryItem(cid: string, body: AddMemory): Promise<SavedMemory> {
      return http.request(memory(cid) + "/items", { method: "POST", body: JSON.stringify(body) });
    },
    updateMemoryItem(cid: string, id: string, body: EditMemory): Promise<SavedMemory> {
      return http.request(memory(cid) + "/items/" + encodeURIComponent(id), {
        method: "PATCH", body: JSON.stringify(body),
      });
    },
    forgetMemoryItem(cid: string, id: string, runId?: string): Promise<ForgetResult> {
      return http.request(memory(cid) + "/items/" + encodeURIComponent(id) + "/forget", {
        method: "POST", body: JSON.stringify({ run_id: runId }),
      });
    },
    listForgottenMemories(cid: string): Promise<ForgottenMemory[]> {
      return http.request(memory(cid) + "/forgotten");
    },
    restoreForgottenMemory(cid: string, id: string): Promise<RestoreResult> {
      return http.request(memory(cid) + "/forgotten/" + encodeURIComponent(id) + "/restore", {
        method: "POST",
      });
    },
    artifactRawUrl, fetchArtifactText, fetchArtifactBlob, listArtifacts, uploadArtifact,
    attachNodeArtifact, detachNodeArtifact, previewCodeAttachment, searchCorpus, resolveSourceRef,
    fetchCorpusDocument, getCanvasModules, refreshCanvasModules, compareMemoryVersion,
    generateMemoryCandidates, listMemoryCandidates, reviewMemoryCandidate,
    compileCanvasContext, validateCanvasComposition,
    listAutomationRules, createAutomationRule, updateAutomationRule,
  };
}
