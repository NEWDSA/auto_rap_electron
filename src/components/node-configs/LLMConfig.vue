<template>
  <div class="space-y-4" @click.stop>
    <el-divider content-position="left">输入设置</el-divider>

    <el-form-item label="输入来源">
      <el-select
        v-model="node.properties.inputSource"
        placeholder="选择输入来源"
        class="w-full"
        @change="handleChange('inputSource')"
      >
        <el-option label="指定变量" value="variable" />
        <el-option label="最近一次提取结果" value="lastExtract" />
        <el-option label="固定文本" value="text" />
      </el-select>
    </el-form-item>

    <el-form-item v-if="node.properties.inputSource !== 'lastExtract'" :label="node.properties.inputSource === 'text' ? '输入文本' : '输入变量名'">
      <el-input
        v-if="node.properties.inputSource === 'text'"
        v-model="node.properties.inputText"
        type="textarea"
        :rows="3"
        placeholder="可直接输入文本，或用 {{变量名}} 引用上游变量"
        @change="handleChange('inputText')"
      />
      <el-input
        v-else
        v-model="node.properties.inputVariable"
        placeholder="例如: fileContent / news_titles"
        @change="handleChange('inputVariable')"
      />
    </el-form-item>

    <el-form-item label="系统提示词">
      <el-input
        v-model="node.properties.systemPrompt"
        type="textarea"
        :rows="3"
        placeholder="例如: 你是一个数据清洗助手，请只输出总结后的纯文本"
        @change="handleChange('systemPrompt')"
      />
    </el-form-item>

    <el-form-item label="用户提示词">
      <el-input
        v-model="node.properties.userPrompt"
        type="textarea"
        :rows="4"
        placeholder="例如: 请总结以下内容：{{input}}；留空时直接把输入内容作为用户消息"
        @change="handleChange('userPrompt')"
      />
      <div v-pre class="text-xs text-gray-500 mt-1">
        支持 {{变量名}} 引用流程变量，{{input}} 代表本节点的输入内容
      </div>
    </el-form-item>

    <el-divider content-position="left">模型配置（本节点独立）</el-divider>

    <el-form-item label="API 地址">
      <el-input
        v-model="node.properties.apiUrl"
        placeholder="例如: https://api.openai.com/v1/chat/completions"
        @change="handleChange('apiUrl')"
      />
    </el-form-item>

    <el-form-item label="API 密钥">
      <el-input
        v-model="node.properties.apiKey"
        type="password"
        show-password
        placeholder="本节点使用的 API Key"
        @change="handleChange('apiKey')"
      />
    </el-form-item>

    <el-form-item label="模型名称">
      <el-input
        v-model="node.properties.model"
        placeholder="例如: gpt-4o-mini / deepseek-chat"
        @change="handleChange('model')"
      />
    </el-form-item>

    <el-form-item label="请求格式">
      <el-select
        v-model="node.properties.requestFormat"
        class="w-full"
        @change="handleChange('requestFormat')"
      >
        <el-option label="OpenAI 兼容" value="openai" />
        <el-option label="Claude Messages" value="claude" />
        <el-option label="自定义模板" value="custom" />
      </el-select>
    </el-form-item>

    <el-form-item label="自定义请求头">
      <el-input
        v-model="node.properties.customHeaders"
        type="textarea"
        :rows="2"
        placeholder="可选，JSON 对象或 Authorization 头内容"
        @change="handleChange('customHeaders')"
      />
    </el-form-item>

    <template v-if="node.properties.requestFormat === 'custom'">
      <el-form-item label="请求体模板">
        <el-input
          v-model="node.properties.requestTemplate"
          type="textarea"
          :rows="4"
          placeholder='{"model":"{{model}}","messages":[{"role":"user","content":"{{prompt}}"}]}'
          @change="handleChange('requestTemplate')"
        />
      </el-form-item>

      <el-form-item label="响应取值路径">
        <el-input
          v-model="node.properties.responsePath"
          placeholder="例如: choices[0].message.content"
          @change="handleChange('responsePath')"
        />
      </el-form-item>
    </template>

    <div class="flex space-x-3">
      <el-form-item label="温度" class="flex-1">
        <el-input-number
          v-model="node.properties.temperature"
          :min="0"
          :max="2"
          :step="0.1"
          :precision="1"
          class="w-full"
          @change="handleChange('temperature')"
        />
      </el-form-item>

      <el-form-item label="最大 Token" class="flex-1">
        <el-input-number
          v-model="node.properties.maxTokens"
          :min="1"
          :max="128000"
          :step="256"
          class="w-full"
          @change="handleChange('maxTokens')"
        />
      </el-form-item>
    </div>

    <el-form-item label="超时时间（秒）">
      <el-input-number
        v-model="node.properties.timeout"
        :min="1"
        :max="3600"
        class="w-full"
        @change="handleChange('timeout')"
      />
    </el-form-item>

    <el-divider content-position="left">输出设置</el-divider>

    <el-form-item label="输出变量名">
      <el-input
        v-model="node.properties.outputVariable"
        placeholder="默认: llm_result"
        @change="handleChange('outputVariable')"
      />
    </el-form-item>

    <el-form-item label="输出格式">
      <el-select
        v-model="node.properties.outputFormat"
        class="w-full"
        @change="handleChange('outputFormat')"
      >
        <el-option label="纯文本" value="text" />
        <el-option label="JSON（校验后写回）" value="json" />
      </el-select>
    </el-form-item>

    <el-form-item label="同步最近提取数据">
      <el-switch
        v-model="node.properties.syncLastExtract"
        @change="handleChange('syncLastExtract')"
      />
      <div class="text-xs text-gray-500 ml-3">开启后导出节点可选择「最近提取的数据」</div>
    </el-form-item>

    <div class="pt-2">
      <el-button class="w-full" :loading="testing" @click="handleTest">
        测试大模型连接
      </el-button>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { ref } from 'vue'
  import { ElMessage } from 'element-plus'
  import { ipcRenderer } from '@/utils/electron'

  const props = defineProps<{
    node: any
  }>()

  const emit = defineEmits(['update'])
  const testing = ref(false)

  const defaults: Record<string, any> = {
    inputSource: 'variable',
    inputVariable: '',
    inputText: '',
    systemPrompt: '',
    userPrompt: '',
    apiUrl: '',
    apiKey: '',
    model: '',
    requestFormat: 'openai',
    customHeaders: '',
    requestTemplate: '',
    responsePath: '',
    temperature: 0.7,
    maxTokens: 4096,
    timeout: 300,
    outputVariable: 'llm_result',
    outputFormat: 'text',
    syncLastExtract: true,
  }

  Object.entries(defaults).forEach(([key, value]) => {
    if (props.node.properties[key] === undefined) {
      props.node.properties[key] = value
    }
  })

  const handleChange = (key: string) => {
    emit('update', key, props.node.properties[key])
  }

  const handleTest = async () => {
    const p = props.node.properties
    if (!p.apiUrl || !p.model) {
      ElMessage.warning('请先填写 API 地址和模型名称')
      return
    }

    testing.value = true
    try {
      const result = await ipcRenderer.invoke('llm:test', {
        apiUrl: p.apiUrl,
        apiKey: p.apiKey,
        model: p.model,
        requestFormat: p.requestFormat,
        customHeaders: p.customHeaders,
        requestTemplate: p.requestTemplate,
        responsePath: p.responsePath,
        temperature: p.temperature,
        maxTokens: p.maxTokens,
        timeout: p.timeout,
      })
      if (result?.success) {
        ElMessage.success(`连接成功：${String(result.content || '').slice(0, 80)}`)
      } else {
        ElMessage.error(result?.error || '连接失败')
      }
    } catch (error: any) {
      ElMessage.error(`测试失败：${error?.message || error}`)
    } finally {
      testing.value = false
    }
  }
</script>
