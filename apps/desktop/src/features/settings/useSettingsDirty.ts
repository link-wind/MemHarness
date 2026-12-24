import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

interface SettingsDirtyContextValue {
  isDirty: boolean;
  setSourceDirty: (key: string, dirty: boolean) => void;
}

const noop = () => {};
const defaultContext: SettingsDirtyContextValue = {
  isDirty: false,
  setSourceDirty: noop,
};

export const SettingsDirtyContext = createContext<SettingsDirtyContextValue>(defaultContext);

export function SettingsDirtyProvider({ children }: { children: ReactNode }) {
  const dirtyKeysRef = useRef<Set<string>>(new Set());
  const [isDirty, setIsDirty] = useState(false);

  const setSourceDirty = useCallback((key: string, dirty: boolean) => {
    const keys = dirtyKeysRef.current;
    const had = keys.has(key);
    if (dirty && !had) {
      keys.add(key);
      setIsDirty(true);
    } else if (!dirty && had) {
      keys.delete(key);
      setIsDirty(keys.size > 0);
    }
  }, []);

  const value = useMemo(
    () => ({ isDirty, setSourceDirty }),
    [isDirty, setSourceDirty]
  );

  return createElement(SettingsDirtyContext.Provider, { value }, children);
}

export function useSettingsDirtyState() {
  return useContext(SettingsDirtyContext);
}

export function useRegisterSettingsDirty(key: string, dirty: boolean) {
  const { setSourceDirty } = useContext(SettingsDirtyContext);
  useEffect(() => {
    setSourceDirty(key, dirty);
  }, [key, dirty, setSourceDirty]);
  useEffect(() => {
    return () => {
      setSourceDirty(key, false);
    };
  }, [key, setSourceDirty]);
}
