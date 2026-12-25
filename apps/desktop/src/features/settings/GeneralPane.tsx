import { Check } from "lucide-react";
import { useShallow } from "zustand/react/shallow";

import {
  SelectMenu,
  SettingsGroup,
  SettingsRow,
  Switch,
  type ThemePreference,
} from "../../components/ui";
import { useWorkspaceStore, type DefaultEntryPage } from "../../stores/useWorkspaceStore";
import type { Translate } from "./SettingsPanes";

export function GeneralPane({ t }: { t: Translate }) {
  const {
    themePreference,
    setThemePreference,
    locale,
    toggleLocale,
    defaultEntryPage,
    setDefaultEntryPage,
    inspectOnSelect,
    toggleInspectOnSelect,
    showMiniMap,
    toggleMiniMap,
  } = useWorkspaceStore(
    useShallow((s) => ({
      themePreference: s.themePreference,
      setThemePreference: s.setThemePreference,
      locale: s.locale,
      toggleLocale: s.toggleLocale,
      defaultEntryPage: s.defaultEntryPage,
      setDefaultEntryPage: s.setDefaultEntryPage,
      inspectOnSelect: s.inspectOnSelect,
      toggleInspectOnSelect: s.toggleInspectOnSelect,
      showMiniMap: s.showMiniMap,
      toggleMiniMap: s.toggleMiniMap,
    }))
  );
  const themes: Array<[ThemePreference, string]> = [
    ["system", t("跟随系统", "System")],
    ["light", t("浅色", "Light")],
    ["dark", t("深色", "Dark")],
  ];
  return (
    <>
      <SettingsGroup title={t("外观主题", "Appearance")} data-setting="theme">
        <div className="prefs-appearance">
          <div className="prefs-themes mt-0">
            {themes.map(([value, label]) => (
              <button
                key={value}
                aria-pressed={themePreference === value}
                onClick={() => setThemePreference(value)}
              >
                <span className="prefs-preview" data-mode={value} aria-hidden>
                  {(value === "system" ? ["light", "dark"] : [value]).map((mode) => (
                    <span className="prefs-sample" key={mode} data-palette={mode}>
                      <span><i /><i /><i /></span>
                      <span><i /><i /><i /></span>
                      <span><i /><i /><i /></span>
                    </span>
                  ))}
                </span>
                <span>
                  {label}
                  {themePreference === value && <Check size={14} />}
                </span>
              </button>
            ))}
          </div>
        </div>
      </SettingsGroup>
      <SettingsGroup title={t("偏好与启动", "Preferences & startup")}>
        <SettingsRow
          data-setting="language"
          label={t("界面语言", "Language")}
          control={
            <SelectMenu
              ariaLabel={t("界面语言", "Language")}
              value={locale}
              align="end"
              onSelect={(v) => {
                if (v !== locale) toggleLocale();
              }}
              options={[
                { value: "zh", label: "简体中文" },
                { value: "en", label: "English" },
              ]}
            />
          }
        />
        <SettingsRow
          data-setting="startup"
          label={t("默认启动入口", "Default landing page")}
          description={t(
            "用于新项目。已有项目优先恢复上次页面，直接链接优先。",
            "For new projects. Existing projects restore the last page. Direct links take priority."
          )}
          control={
            <SelectMenu<DefaultEntryPage>
              ariaLabel={t("默认启动入口", "Default landing page")}
              align="end"
              value={defaultEntryPage}
              onSelect={setDefaultEntryPage}
              options={[
                { value: "memory", label: t("时序记忆中枢", "Temporal Memory Hub") },
                { value: "bots", label: t("Bot 主页", "Bot home") },
                { value: "canvas", label: t("独立画布", "Standalone canvas") },
              ]}
            />
          }
        />
      </SettingsGroup>
      <SettingsGroup title={t("画布交互", "Canvas behavior")}>
        <SettingsRow
          data-setting="inspect"
          label={t("单击显示节点详情", "Inspect nodes on click")}
          description={t(
            "在 Bot 画布内选中节点时展开右栏。关闭后仍可双击编辑。",
            "Open the inspector when selecting a node in Bot Home. Double-click always works."
          )}
          control={
            <Switch
              checked={inspectOnSelect}
              aria-label={t("单击显示节点详情", "Inspect nodes on click")}
              onCheckedChange={toggleInspectOnSelect}
            />
          }
        />
        <SettingsRow
          data-setting="minimap"
          label={t("画布小地图", "Canvas minimap")}
          description={t("中栏宽度不足时自动隐藏。", "Hides when the center pane is too narrow.")}
          control={
            <Switch
              checked={showMiniMap}
              aria-label={t("画布小地图", "Canvas minimap")}
              onCheckedChange={toggleMiniMap}
            />
          }
        />
      </SettingsGroup>
    </>
  );
}
