import type { Selectable } from "kysely";
import type {
  BoardMcpAppDescriptor,
  BoardTab,
  BoardWidget,
  BoardWidgetDeclared,
} from "../../packages/gateway-protocol/src/index.js";
import type {
  BoardTabs as BoardTabRow,
  BoardWidgets as BoardWidgetRow,
} from "../state/openclaw-agent-db.generated.js";
import { normalizeBoardWidgetDeclared } from "./board-capabilities.js";
import { BoardValidationError } from "./board-layout.js";
import { createBoardDeclaredSummary } from "./board-store.js";

export type SelectedBoardTabRow = Selectable<BoardTabRow>;
export type SelectedBoardWidgetRow = Selectable<BoardWidgetRow>;

const BOARD_GRANT_SEMANTICS_VERSION = 2;

export type ParsedBoardManifest = {
  declared?: BoardWidgetDeclared;
  grantSemanticsVersion?: number;
  mcpAppGrantGeneration?: string;
};

export function parseManifest(value: string): ParsedBoardManifest {
  const parsed = JSON.parse(value) as {
    netOrigins?: unknown;
    tools?: unknown;
    grantSemanticsVersion?: unknown;
    mcpAppGrantGeneration?: unknown;
  };
  const netOrigins = Array.isArray(parsed.netOrigins)
    ? parsed.netOrigins.filter((entry): entry is string => typeof entry === "string")
    : undefined;
  const tools = Array.isArray(parsed.tools)
    ? parsed.tools.filter((entry): entry is string => typeof entry === "string")
    : undefined;
  const mcpAppGrantGeneration =
    typeof parsed.mcpAppGrantGeneration === "string" &&
    /^[a-f0-9]{32}$/u.test(parsed.mcpAppGrantGeneration)
      ? parsed.mcpAppGrantGeneration
      : undefined;
  try {
    const declared = normalizeBoardWidgetDeclared({
      ...(netOrigins?.length ? { netOrigins } : {}),
      ...(tools?.length ? { tools } : {}),
    });
    return {
      ...(declared ? { declared } : {}),
      ...(parsed.grantSemanticsVersion === BOARD_GRANT_SEMANTICS_VERSION
        ? { grantSemanticsVersion: BOARD_GRANT_SEMANTICS_VERSION }
        : {}),
      ...(mcpAppGrantGeneration ? { mcpAppGrantGeneration } : {}),
    };
  } catch (error) {
    if (error instanceof BoardValidationError) {
      // Unsafe manifests persisted before declaration validation lose their
      // entire authority; retaining a partial old grant would widen access.
      return {};
    }
    throw error;
  }
}

export function serializeManifest(
  declared: BoardWidgetDeclared | undefined,
  grantState: BoardWidget["grantState"],
  mcpAppGrantGeneration?: string,
): string {
  return JSON.stringify({
    ...declared,
    ...(grantState === "granted" ? { grantSemanticsVersion: BOARD_GRANT_SEMANTICS_VERSION } : {}),
    ...(mcpAppGrantGeneration ? { mcpAppGrantGeneration } : {}),
  });
}

export function effectiveGrantState(
  grantState: BoardWidget["grantState"],
  manifest: ParsedBoardManifest,
): BoardWidget["grantState"] {
  if (!manifest.declared) {
    // Losing an invalid legacy declaration removes authority, never an
    // operator's explicit rejection of the widget document itself.
    return grantState === "rejected" ? "rejected" : "none";
  }
  if (
    grantState === "granted" &&
    manifest.grantSemanticsVersion !== BOARD_GRANT_SEMANTICS_VERSION
  ) {
    // Older stores rebound granted_sha after byte changes. Their hashes cannot
    // prove operator approval under the byte-frozen capability contract.
    return "pending";
  }
  return grantState;
}

export function parseDescriptor(value: string): BoardMcpAppDescriptor {
  return JSON.parse(value) as BoardMcpAppDescriptor;
}

export function rowToTab(row: SelectedBoardTabRow): BoardTab {
  return {
    tabId: row.tab_id,
    title: row.title,
    position: row.position,
    chatDock: row.chat_dock as BoardTab["chatDock"],
  };
}

export function rowToWidget(row: SelectedBoardWidgetRow): BoardWidget {
  const manifest = parseManifest(row.manifest);
  const declared = manifest.declared;
  const declaredSummary = createBoardDeclaredSummary(declared);
  const instanceId =
    row.content_kind === "mcp-app" ? manifest.mcpAppGrantGeneration : row.view_generation;
  return {
    name: row.name,
    tabId: row.tab_id,
    ...(row.title !== null ? { title: row.title } : {}),
    contentKind: row.content_kind as BoardWidget["contentKind"],
    sizeW: row.size_w,
    sizeH: row.size_h,
    position: row.position,
    grantState: effectiveGrantState(row.grant_state as BoardWidget["grantState"], manifest),
    revision: row.revision,
    ...(instanceId ? { instanceId } : {}),
    ...(declaredSummary ? { declaredSummary } : {}),
    ...(declared ? { declared } : {}),
  };
}
