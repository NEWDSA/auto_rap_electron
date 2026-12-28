<template>
  <el-tooltip content="运行配置" placement="bottom">
    <el-button type="text" class="app-config-btn" @click="openDialog">
      <el-icon class="mr-1"><Setting /></el-icon>
      <span>运行配置</span>
    </el-button>
  </el-tooltip>

  <el-dialog
    v-model="visible"
    title="运行配置"
    width="480px"
    append-to-body
    :close-on-click-modal="false"
  >
    <div class="config-list">
      <div class="config-item">
        <div class="config-item__info">
          <div class="config-item__title">开机自启动</div>
          <div class="config-item__desc">登录系统后自动启动 AutoRAP（默认开启）</div>
        </div>
        <el-switch v-model="form.autoLaunch" />
      </div>

      <div class="config-item">
        <div class="config-item__info">
          <div class="config-item__title">保持后台运行</div>
          <div class="config-item__desc">
            关闭主窗口时最小化到系统托盘，流程任务继续在后台运行（默认开启）
          </div>
        </div>
        <el-switch v-model="form.keepRunningInBackground" />
      </div>
    </div>

    <div class="config-tip">
      配置会自动保存到本地，重启应用后依然生效；开机自启动且开启后台运行时，将在登录后直接隐藏到托盘运行。
    </div>

    <template #footer>
      <el-button @click="visible = false">取消</el-button>
      <el-button type="primary" :loading="saving" @click="saveSettings">保存配置</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
  import { reactive, ref } from 'vue'
  import { ElMessage } from 'element-plus'
  import { Setting } from '@element-plus/icons-vue'

  interface RuntimeSettings {
    autoLaunch: boolean
    keepRunningInBackground: boolean
  }

  const visible = ref(false)
  const saving = ref(false)

  // 默认配置：开机自启动 + 保持后台运行
  const form = reactive<RuntimeSettings>({
    autoLaunch: true,
    keepRunningInBackground: true,
  })

  const getElectronAPI = () => (window as any).electronAPI

  const openDialog = async () => {
    visible.value = true
    try {
      const electronAPI = getElectronAPI()
      if (!electronAPI) return
      const res = await electronAPI.invoke('app-settings:get')
      if (res?.success && res.data) {
        form.autoLaunch = res.data.autoLaunch !== false
        form.keepRunningInBackground = res.data.keepRunningInBackground !== false
      }
    } catch (error) {
      console.error('读取运行配置失败:', error)
      ElMessage.error('读取运行配置失败')
    }
  }

  const saveSettings = async () => {
    const electronAPI = getElectronAPI()
    if (!electronAPI) {
      ElMessage.warning('请在桌面客户端中使用此配置')
      return
    }

    saving.value = true
    try {
      const res = await electronAPI.invoke('app-settings:update', {
        autoLaunch: form.autoLaunch,
        keepRunningInBackground: form.keepRunningInBackground,
      })

      if (res?.success) {
        if (res.data) {
          form.autoLaunch = res.data.autoLaunch !== false
          form.keepRunningInBackground = res.data.keepRunningInBackground !== false
        }
        ElMessage.success('运行配置已保存')
        visible.value = false
      } else {
        ElMessage.error('保存运行配置失败: ' + (res?.error || '未知错误'))
      }
    } catch (error: any) {
      console.error('保存运行配置失败:', error)
      ElMessage.error('保存运行配置失败: ' + (error?.message || String(error)))
    } finally {
      saving.value = false
    }
  }
</script>

<style lang="postcss" scoped>
  .app-config-btn {
    @apply rounded-lg;
    border: 1px solid transparent;
  }

  .app-config-btn:hover {
    border-color: var(--border-color-light);
    background: rgba(255, 255, 255, 0.22);
  }

  .dark .app-config-btn:hover {
    background: rgba(15, 23, 42, 0.35);
  }

  .config-list {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .config-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 14px 16px;
    border: 1px solid var(--border-color-light, #ebeef5);
    border-radius: 10px;
  }

  .config-item__info {
    flex: 1;
    min-width: 0;
  }

  .config-item__title {
    font-size: 14px;
    font-weight: 500;
  }

  .config-item__desc {
    margin-top: 4px;
    font-size: 12px;
    line-height: 1.5;
    color: var(--text-color-secondary, #909399);
  }

  .config-tip {
    margin-top: 14px;
    font-size: 12px;
    line-height: 1.6;
    color: var(--text-color-secondary, #909399);
  }
</style>
