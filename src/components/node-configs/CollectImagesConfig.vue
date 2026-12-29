<template>
  <div class="collect-images-config space-y-4" @click.stop>
    <el-form-item label="元素选择器" required>
      <el-input
        v-model="node.properties.selector"
        placeholder="请输入图片元素选择器，例如: img.gallery-item"
        @change="handleChange('selector')"
      />
      <div class="config-tip">获取匹配该选择器的所有相似元素（图片地址列表）</div>
    </el-form-item>

    <el-form-item label="提取属性">
      <el-select
        v-model="node.properties.attr"
        placeholder="选择图片地址属性"
        class="w-full"
        @change="handleChange('attr')"
      >
        <el-option label="自动识别 (src / data-src / background-image)" value="auto" />
        <el-option label="src" value="src" />
        <el-option label="data-src" value="data-src" />
        <el-option label="background-image" value="background-image" />
      </el-select>
    </el-form-item>

    <el-form-item label="基准 URL">
      <el-input
        v-model="node.properties.baseUrl"
        placeholder="留空则使用当前页面 URL"
        @change="handleChange('baseUrl')"
      />
      <div class="config-tip">用于将相对路径（如 /images/a.jpg）补全为完整地址</div>
    </el-form-item>

    <el-form-item label="输出变量名">
      <el-input
        v-model="node.properties.outputVariable"
        placeholder="例如: imageUrls"
        @change="handleChange('outputVariable')"
      />
      <div class="config-tip">采集到的图片地址列表将写入该变量，供后续「下载文件」节点引用</div>
    </el-form-item>

    <el-row :gutter="12">
      <el-col :span="12">
        <el-form-item label="超时（秒）">
          <el-input-number
            v-model="node.properties.timeout"
            :min="1"
            :max="600"
            controls-position="right"
            class="w-full"
            @change="handleChange('timeout')"
          />
        </el-form-item>
      </el-col>
      <el-col :span="12">
        <el-form-item label="去重">
          <div class="dedupe-switch">
            <el-checkbox v-model="node.properties.dedupe" @change="handleChange('dedupe')">
              去除重复地址
            </el-checkbox>
          </div>
        </el-form-item>
      </el-col>
    </el-row>
  </div>
</template>

<script setup lang="ts">
  import type { FlowNode } from '@/types/node-config'

  const props = defineProps<{
    node: FlowNode
  }>()

  const emit = defineEmits<{
    (e: 'update', key: string): void
  }>()

  // 初始化缺失的默认属性，直接写入 node.properties，保证序列化与执行器拿到一致默认值
  const defaults: Record<string, any> = {
    selector: '',
    attr: 'auto',
    baseUrl: '',
    dedupe: true,
    outputVariable: 'imageUrls',
    timeout: 30,
  }
  for (const [key, value] of Object.entries(defaults)) {
    if (props.node.properties[key] === undefined) {
      props.node.properties[key] = value
    }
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

  .dedupe-switch {
    display: flex;
    align-items: center;
    min-height: 32px;
  }
</style>
