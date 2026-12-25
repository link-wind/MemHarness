import { useEffect, useState } from "react";
import { ArrowLeft, ChevronDown, Plus, Search } from "lucide-react";
import { SelectMenu } from "../../components/ui";
import type { Project } from "../../api/types";
import { useWorkspaceStore } from "../../stores/useWorkspaceStore";
import { enterProject } from "../../stores/projectNavigation";
import { reportError } from "../agents/dispatch";
import { Icon } from "./DeskControls";

const ADD_PROJECT_VALUE = "__add_project__";

function WorkspaceMark({ name }: { name: string }) {
  const initial = (name.trim().charAt(0) || "M").toUpperCase();
  return (
    <span className="desk-ws-mark" aria-hidden>
      {initial}
    </span>
  );
}

export function ProjectPicker({
  zh,
  add,
  searchOpen,
  onToggleSearch,
  back,
}: {
  zh: boolean;
  add: () => void;
  searchOpen: boolean;
  onToggleSearch: () => void;
  back?: () => void;
}) {
  const client = useWorkspaceStore((s) => s.client);
  const workspace = useWorkspaceStore((s) => s.workspace);
  const [projects, setProjects] = useState<Project[]>([]);

  useEffect(() => {
    if (!workspace?.project_id || !client) return;
    let active = true;
    client
      .listProjects()
      .then((rows) => {
        if (active) setProjects(rows);
      })
      .catch(reportError);
    return () => {
      active = false;
    };
  }, [client, workspace?.project_id]);

  const title = workspace?.name || "MemHarness";
  const options = [
    ...projects.map((p) => ({
      value: p.id,
      label: p.name,
      description: p.root_path ?? p.kind,
    })),
    {
      value: ADD_PROJECT_VALUE,
      label: zh ? "打开或添加项目…" : "Open or add project…",
      icon: <Plus size={14} aria-hidden="true" />,
      dividerBefore: projects.length > 0,
    },
  ];

  return (
    <div className="desk-ws-header" data-tauri-drag-region="">
      {workspace?.project_id ? (
        <SelectMenu
          value={workspace.project_id}
          ariaLabel={zh ? "切换项目" : "Switch project"}
          variant="ghost"
          size="sm"
          className="desk-ws-trigger min-w-0 flex-1"
          leadingIcon={<WorkspaceMark name={title} />}
          placeholder={title}
          options={options}
          onSelect={(id) => {
            if (id === ADD_PROJECT_VALUE) {
              add();
              return;
            }
            if (id !== workspace.project_id) {
              void enterProject({ id }).catch(reportError);
            }
          }}
        />
      ) : (
        <button
          type="button"
          className="desk-ws-trigger min-w-0 flex-1"
          onClick={add}
          title={workspace?.workspace_dir || title}
        >
          <WorkspaceMark name={title} />
          <span className="truncate">{title}</span>
          <ChevronDown size={12} className="desk-ws-chevron" aria-hidden="true" />
        </button>
      )}
      {back && (
        <Icon label={zh ? "返回" : "Back"} onClick={back}>
          <ArrowLeft />
        </Icon>
      )}
      <button
        type="button"
        className="desk-icon"
        aria-label={zh ? "搜索 (⌘K)" : "Search (⌘K)"}
        aria-pressed={searchOpen}
        title={zh ? "搜索 (⌘K)" : "Search (⌘K)"}
        onClick={onToggleSearch}
      >
        <Search />
      </button>
    </div>
  );
}
