<template>
  <div class="desktop-config">
    <el-alert
      type="info"
      :closable="false"
      show-icon
      title="系统级操作：在电脑屏幕上直接控制鼠标和键盘"
      class="mb-3"
    />

    <el-form-item label="操作类型">
      <el-select v-model="props.node.properties.actionType" @change="handleChange('actionType')">
        <el-option label="鼠标点击" value="click" />
        <el-option label="文本输入" value="type" />
        <el-option label="键盘按键" value="key" />
        <el-option label="鼠标滚动" value="scroll" />
        <el-option label="移动鼠标" value="move" />
      </el-select>
    </el-form-item>

    <!-- 点击 / 滚动 / 移动 坐标 -->
    <template
      v-if="['click', 'scroll', 'move'].includes(props.node.properties.actionType || 'click')"
    >
      <el-form-item label="屏幕 X 坐标（物理像素）">
        <el-input-number
          v-model="props.node.properties.x"
          :min="0"
          :step="10"
          @change="handleChange('x')"
        />
      </el-form-item>
      <el-form-item label="屏幕 Y 坐标（物理像素）">
        <el-input-number
          v-model="props.node.properties.y"
          :min="0"
          :step="10"
          @change="handleChange('y')"
        />
      </el-form-item>
      <div v-if="props.node.properties.coordinateSpace === 'physical'" class="text-xs text-gray-500 mb-3">
        录制坐标为屏幕物理像素（与截图一致），执行时直接使用、无需缩放换算。<span v-if="props.node.properties.logicalX !== undefined && props.node.properties.logicalY !== undefined">历史录制节点已自动按真实像素校正。</span>
      </div>
    </template>

    <!-- 点击选项 -->
    <template v-if="(props.node.properties.actionType || 'click') === 'click'">
      <el-form-item label="鼠标按键">
        <el-select v-model="props.node.properties.button" @change="handleChange('button')">
          <el-option label="左键" value="left" />
          <el-option label="右键" value="right" />
          <el-option label="中键" value="middle" />
        </el-select>
      </el-form-item>
      <el-form-item label="点击次数">
        <el-input-number
          v-model="props.node.properties.clickCount"
          :min="1"
          :max="5"
          @change="handleChange('clickCount')"
        />
      </el-form-item>
    </template>

    <!-- 文本输入 -->
    <template v-if="props.node.properties.actionType === 'type'">
      <el-form-item label="输入文本">
        <el-input
          v-model="props.node.properties.text"
          type="textarea"
          :rows="3"
          placeholder="要输入的文本（支持中文，中文会通过剪贴板粘贴）"
          @change="handleChange('text')"
        />
      </el-form-item>
      <el-form-item label="字符间隔 (毫秒)">
        <el-input-number
          v-model="props.node.properties.typingDelay"
          :min="0"
          :max="1000"
          :step="10"
          @change="handleChange('typingDelay')"
        />
      </el-form-item>
    </template>

    <!-- 按键 -->
    <template v-if="props.node.properties.actionType === 'key'">
      <el-form-item label="按键">
        <el-input
          v-model="props.node.properties.key"
          placeholder="例如：Return、Escape、Tab、A、F5"
          @change="handleChange('key')"
        />
      </el-form-item>
      <el-form-item label="修饰键">
        <el-select
          v-model="props.node.properties.modifiers"
          multiple
          placeholder="可选，例如 Ctrl + C"
          @change="handleChange('modifiers')"
        >
          <el-option label="Ctrl" value="Control" />
          <el-option label="Shift" value="Shift" />
          <el-option label="Alt" value="Alt" />
          <el-option label="Win" value="Meta" />
        </el-select>
      </el-form-item>
    </template>

    <!-- 滚动 -->
    <template v-if="props.node.properties.actionType === 'scroll'">
      <el-form-item label="滚动方向">
        <el-select
          v-model="props.node.properties.scrollDirection"
          @change="handleChange('scrollDirection')"
        >
          <el-option label="向上" value="up" />
          <el-option label="向下" value="down" />
          <el-option label="向左" value="left" />
          <el-option label="向右" value="right" />
        </el-select>
      </el-form-item>
      <el-form-item label="滚动格数">
        <el-input-number
          v-model="props.node.properties.scrollAmount"
          :min="1"
          :max="100"
          @change="handleChange('scrollAmount')"
        />
      </el-form-item>
    </template>

    <!-- 执行前等待 -->
    <el-form-item label="执行前等待 (毫秒)">
      <el-input-number
        v-model="props.node.properties.delay"
        :min="0"
        :max="60000"
        :step="100"
        @change="handleChange('delay')"
      />
    </el-form-item>
  </div>
</template>

<script setup lang="ts">
  import type { NodeConfigProps } from '@/types/node-config'

  const props = defineProps<NodeConfigProps>()
  const emit = defineEmits<{
    (e: 'update', key: string): void
  }>()

  const handleChange = (key: string) => {
    emit('update', key)
  }
</script>
