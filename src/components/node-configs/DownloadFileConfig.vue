<template>
  <div class="download-file-config space-y-4" @click.stop>
    <el-form-item label="下载方式">
      <el-select
        v-model="node.properties.downloadMode"
        placeholder="选择下载方式"
        class="w-full"
        @change="handleChange('downloadMode')"
      >
        <el-option label="URL 直接下载" value="url" />
        <el-option label="点击元素下载" value="click" />
      </el-select>
      <div v-pre class="config-tip">URL 模式支持 {{imageUrls}} 等变量引用；点击模式等待浏览器触发的下载</div>
    </el-form-item>

    <el-form-item v-if="node.properties.downloadMode === 'url'" label="下载地址">
      <el-input
        v-model="node.properties.url"
        placeholder="请输入文件下载 URL，或引用 {{imageUrls[0]}}"
        @change="handleChange('url')"
      />
    </el-form-item>

    <el-form-item v-else label="元素选择器">
      <el-input
        v-model="node.properties.selector"
        placeholder="请输入下载按钮/链接选择器，例如: a.download-btn"
        @change="handleChange('selector')"
      />
    </el-form-item>

    <el-form-item label="保存目录" required>
      <directory-selector
        v-model="node.properties.saveDir"
        @update:model-value="handleChange('saveDir')"
      />
      <div class="config-tip">文件将保存到此目录，留空则执行时报错</div>
    </el-form-item>

    <el-row :gutter="12">
      <el-col :span="12">
        <el-form-item label="文件名（选填）">
          <el-input
            v-model="node.properties.fileName"
            placeholder="留空使用服务器文件名"
            @change="handleChange('fileName')"
          />
        </el-form-item>
      </el-col>
      <el-col :span="12">
        <el-form-item label="同名处理">
          <el-select
            v-model="node.properties.overwrite"
            class="w-full"
            @change="handleChange('overwrite')"
          >
            <el-option label="自动重命名" value="rename" />
            <el-option label="覆盖原文件" value="overwrite" />
            <el-option label="跳过下载" value="skip" />
          </el-select>
        </el-form-item>
      </el-col>
    </el-row>

    <el-form-item label="等待下载完成">
      <el-checkbox v-model="node.properties.waitComplete" @change="handleChange('waitComplete')">
        等待文件写入完成后再执行下一步
      </el-checkbox>
    </el-form-item>

    <el-form-item label="复用浏览器会话">
      <el-checkbox v-model="node.properties.reuseSession" @change="handleChange('reuseSession')">
        复用当前浏览器 Cookie / 登录态
      </el-checkbox>
    </el-form-item>

    <el-row :gutter="12">
      <el-col :span="12">
        <el-form-item label="下载超时（秒）">
          <el-input-number
            v-model="node.properties.timeout"
            :min="1"
            :max="3600"
            controls-position="right"
            class="w-full"
            @change="handleChange('timeout')"
          />
        </el-form-item>
      </el-col>
      <el-col :span="12">
        <el-form-item v-if="node.properties.downloadMode === 'click'" label="点击超时（秒）">
          <el-input-number
            v-model="node.properties.clickTimeout"
            :min="1"
            :max="600"
            controls-position="right"
            class="w-full"
            @change="handleChange('clickTimeout')"
          />
        </el-form-item>
      </el-col>
    </el-row>

    <el-form-item label="输出变量名">
      <el-input
        v-model="node.properties.outputVariable"
        placeholder="例如: downloadPath"
        @change="handleChange('outputVariable')"
      />
      <div class="config-tip">下载完成后的本地文件路径将写入该变量</div>
    </el-form-item>
  </div>
</template>

<script setup lang="ts">
  import type { FlowNode } from '@/types/node-config'
  import DirectorySelector from '../DirectorySelector.vue'

  const props = defineProps<{
    node: FlowNode
  }>()

  const emit = defineEmits<{
    (e: 'update', key: string): void
  }>()

  // 初始化缺失的默认属性，直接写入 node.properties，保证序列化与执行器拿到一致默认值
  const defaults: Record<string, any> = {
    downloadMode: 'url',
    url: '',
    selector: '',
    saveDir: '',
    fileName: '',
    overwrite: 'rename',
    waitComplete: true,
    timeout: 300,
    clickTimeout: 30,
    reuseSession: true,
    outputVariable: 'downloadPath',
  }
  for (const [key, value] of Object.entries(defaults)) {
    if (props.node.properties[key] === undefined || props.node.properties[key] === null) {
      props.node.properties[key] = value
    }
  }
  // 兼容历史节点中 overwrite 为 boolean 的情况，下载节点统一使用字符串策略
  if (!['rename', 'overwrite', 'skip'].includes(props.node.properties.overwrite as string)) {
    props.node.properties.overwrite = 'rename'
  }

  const handleChange = (key: string) => {
    emit('update', key)
  }
</script>

<style scoped>
  .config-tip {
    font-size: 12px;
    color: var(--el-text-color-secondary);
    margin-top: 4px;
    line-height: 1.4;
  }
</style>
