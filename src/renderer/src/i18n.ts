import { useMemo } from 'react'
import { translate, type TranslationKey } from '../../shared/i18n'
import { useAppStore } from './store'

type Translate = (key: TranslationKey, params?: Record<string, string | number>) => string

/** 依設定的介面語言取得翻譯函式；切換語言會立即重新渲染 */
export function useI18n(): { t: Translate } {
  const language = useAppStore((state) => state.settings.language)
  return useMemo<{ t: Translate }>(
    () => ({
      t: (key, params) => {
        let text = translate(language, key)
        if (params) {
          for (const [name, value] of Object.entries(params)) {
            text = text.split(`{${name}}`).join(String(value))
          }
        }
        return text
      }
    }),
    [language]
  )
}
