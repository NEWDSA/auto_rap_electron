import { defineStore } from 'pinia'
import { useDark, useToggle } from '@vueuse/core'

// 扩展Element类型，增加__vue__属性访问
declare global {
  interface Element {
    __vue__?: {
      doLayout?: () => void
      [key: string]: any
    }
  }
}

export const useThemeStore = defineStore('theme', () => {
  // 使用 VueUse 的 useDark 和 useToggle 来管理暗色主题
  const isDark = useDark({
    // 在 html 标签上添加 class="dark"
    selector: 'html',
  })

  const toggleDark = useToggle(isDark)

  // 简化后的切换函数
  const toggleDarkEnhanced = () => {
    toggleDark()

    // 多次触发resize事件，确保UI组件都能完全响应主题变化
    // 延迟不同时间点触发，确保覆盖所有可能的组件初始化或更新时机
    const delays = [50, 200, 500]
    delays.forEach((delay: number) => {
      setTimeout(() => {
        window.dispatchEvent(new Event('resize'))

        // 强制刷新可能存在的表格组件
        document.querySelectorAll('.el-table').forEach((table: Element) => {
          if (table instanceof HTMLElement && table.classList.contains('el-table')) {
            // 尝试更安全的方法触发表格布局刷新
            const event = new Event('resize', { bubbles: true })
            table.dispatchEvent(event)
          }
        })
      }, delay)
    })
  }

  return {
    isDark,
    toggleDark: toggleDarkEnhanced,
  }
})
