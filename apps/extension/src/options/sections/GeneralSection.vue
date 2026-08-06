<script setup lang="ts">
import { useSettingsStore } from '@tuple-gpt/chat-vue'
import { storeToRefs } from 'pinia'
import { ThemeName } from '@tuple-gpt/chat-vue'
import { SunIcon, MoonIcon, ComputerDesktopIcon } from '@heroicons/vue/24/solid'
import type { Component } from 'vue'

const settingsStore = useSettingsStore()
const { settings } = storeToRefs(settingsStore)

const themeIcons: Record<(typeof ThemeName)[keyof typeof ThemeName], Component> = {
  light: SunIcon,
  dark: MoonIcon,
  system: ComputerDesktopIcon,
}
</script>

<template>
  <div class="space-y-8">
    <!-- 主题设置 -->
    <div>
      <h2 class="mb-4 text-xl font-semibold text-foreground">主题设置</h2>
      <p class="mb-4 text-muted-foreground">
        选择一个主题。设为"系统"将自动匹配您操作系统的外观设置。
      </p>
      <div class="grid grid-cols-3 gap-4">
        <label
          v-for="theme in ThemeName"
          :key="theme"
          :class="[
            'cursor-pointer rounded-lg border-2 p-4 text-center transition-all duration-200',
            settings.theme === theme
              ? 'border-primary bg-primary/10'
              : 'border-border hover:border-primary/50',
          ]"
        >
          <input
            type="radio"
            name="theme"
            :value="theme"
            class="sr-only"
            :checked="settings.theme === theme"
            @change="
              settingsStore.updateSettings({
                theme: ($event.target as HTMLInputElement).value as any,
              })
            "
          />
          <component
            :is="themeIcons[theme]"
            class="w-8 h-8 mx-auto mb-2"
            :class="settings.theme === theme ? 'text-primary' : 'text-muted-foreground'"
          />
          <span class="font-medium capitalize text-foreground">{{ theme }}</span>
        </label>
      </div>
    </div>
  </div>
</template>
