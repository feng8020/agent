<script setup lang="ts">
/**
 * 访问日志（隐藏页）
 *
 * 进入方式：地址栏输入 `/#/log`，界面上没有任何入口（需求：不在页面上显示）。
 *
 * 用途：定位「谁访问了什么、有没有报错、后端返回什么错、前端输入了什么」。
 * 数据来源：`GET /log/list`（后端接口需 Backend Agent 实现，见 api/log.ts 顶部契约）。
 */
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import AppButton from '@/components/common/AppButton.vue'
import AppEmpty from '@/components/common/AppEmpty.vue'
import AppErrorState from '@/components/common/AppErrorState.vue'
import AppIcon from '@/components/common/AppIcon.vue'
import AppInput from '@/components/common/AppInput.vue'
import AppSpinner from '@/components/common/AppSpinner.vue'
import { listLogs } from '@/api/log'
import { getErrorMessage } from '@/api/request'
import type { LogEntry, LogKind } from '@/types/log'
import { copyText } from '@/utils/clipboard'
import { debounce } from '@/utils/format'
import { flushLogs } from '@/utils/logReporter'
import { useToast } from '@/composables/useToast'

const router = useRouter()
const toast = useToast()

/** 每页条数 */
const PAGE_SIZE = 20

/** 日志类型文案 */
const KIND_LABELS: Record<string, string> = {
  request: '接口',
  page: '页面',
  error: '异常'
}

const logs = ref<LogEntry[]>([])
const total = ref(0)
const page = ref(1)
const loading = ref(false)
const error = ref('')

/** 筛选条件 */
const keyword = ref('')
const onlyError = ref(false)
const kind = ref<LogKind | ''>('')

/** 当前展开的日志 id（同一时间只展开一条，避免页面过长） */
const expandedId = ref('')

const KIND_FILTERS: readonly { label: string; value: LogKind | '' }[] = [
  { label: '全部', value: '' },
  { label: '接口', value: 'request' },
  { label: '页面', value: 'page' },
  { label: '异常', value: 'error' }
]

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / PAGE_SIZE)))

const load = async (): Promise<void> => {
  loading.value = true
  error.value = ''

  try {
    const result = await listLogs({
      page: page.value,
      pageSize: PAGE_SIZE,
      keyword: keyword.value,
      onlyError: onlyError.value,
      kind: kind.value
    })

    logs.value = result.list
    total.value = result.total
  } catch (err) {
    error.value = getErrorMessage(err)
    logs.value = []
    total.value = 0
  } finally {
    loading.value = false
  }
}

/** 关键字输入防抖，避免每敲一个字就请求一次 */
const reloadDebounced = debounce(() => {
  void load()
}, 300)

watch([keyword, onlyError, kind], () => {
  page.value = 1
  reloadDebounced()
})

/** 页面卸载前把队列里的日志送出去（离开日志页时能看到最新记录） */
onBeforeUnmount(flushLogs)

const refresh = (): void => {
  expandedId.value = ''
  void load()
}

const goPage = (next: number): void => {
  const target = Math.min(Math.max(1, next), totalPages.value)
  if (target === page.value) return

  page.value = target
  expandedId.value = ''
  void load()
}

const toggle = (id: string): void => {
  expandedId.value = expandedId.value === id ? '' : id
}

/** 时间展示：2025-01-01 10:00:33 */
const formatTime = (value: string): string => {
  if (!value) return ''

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value

  const pad = (input: number): string => String(input).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** 谁访问的：优先昵称，其次用户名，都没有说明是未登录请求 */
const whoOf = (log: LogEntry): string => log.nickname || log.username || '未登录'

/** 耗时展示 */
const durationOf = (log: LogEntry): string => (log.durationMs > 0 ? `${log.durationMs} ms` : '')

/** 内容为空时的占位文案 */
const payloadOf = (text: string, empty: string): string => text || empty

const copyLog = async (log: LogEntry): Promise<void> => {
  const ok = await copyText(JSON.stringify(log, null, 2))
  if (ok) toast.success('已复制该条日志')
  else toast.error('复制失败，请重试')
}

const goBack = (): void => {
  void router.replace({ name: 'chat' })
}

onMounted(load)
</script>

<template>
  <div class="log-page">
    <header class="log-page__header">
      <div class="log-page__title-group">
        <AppButton variant="ghost" size="sm" title="返回聊天" @click="goBack">
          <template #icon>
            <AppIcon name="back" :size="14" />
          </template>
          返回
        </AppButton>
        <h1 class="log-page__title">访问日志</h1>
        <span class="log-page__count">共 {{ total }} 条</span>
      </div>

      <AppButton variant="secondary" size="sm" title="刷新" :loading="loading" @click="refresh">
        刷新
      </AppButton>
    </header>

    <p class="log-page__hint">
      记录谁访问了什么、是否报错、后端返回的错误信息以及前端提交的内容。此页面无界面入口，仅可通过地址栏
      <code>/#/log</code> 进入。
    </p>

    <!-- 筛选区 -->
    <section class="filters">
      <AppInput
        v-model="keyword"
        class="filters__search"
        placeholder="搜索操作、路径、错误信息、用户名"
      />

      <div class="filters__kinds" role="group" aria-label="日志类型">
        <button
          v-for="item in KIND_FILTERS"
          :key="item.value || 'all'"
          type="button"
          class="chip"
          :class="{ 'is-active': kind === item.value }"
          @click="kind = item.value"
        >
          {{ item.label }}
        </button>
      </div>

      <label class="filters__toggle">
        <input v-model="onlyError" type="checkbox" class="filters__checkbox" />
        <span>只看报错</span>
      </label>
    </section>

    <!-- 状态：加载 / 错误 / 空 / 列表 -->
    <div v-if="loading && logs.length === 0" class="log-page__center">
      <AppSpinner :size="20" />
      <span class="log-page__center-text">正在加载日志…</span>
    </div>

    <AppErrorState
      v-else-if="error"
      :message="error"
      description="日志查询失败，请确认后端 /log/list 接口已实现"
      @retry="refresh"
    />

    <AppEmpty
      v-else-if="logs.length === 0"
      icon="file"
      title="暂无日志"
      :description="
        onlyError || keyword || kind
          ? '当前筛选条件下没有记录，试试放宽条件'
          : '还没有采集到访问记录'
      "
    />

    <template v-else>
      <ul class="log-list">
        <li
          v-for="log in logs"
          :key="log.id"
          class="log-item"
          :class="{ 'is-error': !log.ok, 'is-open': expandedId === log.id }"
        >
          <button type="button" class="log-item__head" @click="toggle(log.id)">
            <span class="log-item__status" :class="log.ok ? 'is-ok' : 'is-bad'">
              {{ log.ok ? '成功' : '报错' }}
            </span>

            <span class="log-item__action">{{ log.action || '未命名操作' }}</span>

            <span class="log-item__kind">{{ KIND_LABELS[log.kind] ?? log.kind }}</span>

            <span class="log-item__who">{{ whoOf(log) }}</span>

            <span class="log-item__time">{{ formatTime(log.createdAt) }}</span>

            <AppIcon
              name="chevron-down"
              :size="14"
              class="log-item__chevron"
              :class="{ 'is-open': expandedId === log.id }"
            />
          </button>

          <div class="log-item__meta">
            <span v-if="log.method" class="tag tag--method">{{ log.method }}</span>
            <span class="tag tag--path">{{ log.path || '—' }}</span>
            <span v-if="log.statusCode > 0" class="tag">状态 {{ log.statusCode }}</span>
            <span v-if="durationOf(log)" class="tag">{{ durationOf(log) }}</span>
          </div>

          <p v-if="!log.ok && log.errorMessage" class="log-item__error">
            {{ log.errorMessage }}
          </p>

          <!-- 展开详情 -->
          <div v-if="expandedId === log.id" class="detail">
            <div class="detail__bar">
              <span class="detail__title">完整信息</span>
              <AppButton variant="secondary" size="sm" @click="copyLog(log)">复制</AppButton>
            </div>

            <dl class="detail__grid">
              <div class="detail__row">
                <dt>操作</dt>
                <dd>{{ log.action || '—' }}</dd>
              </div>
              <div class="detail__row">
                <dt>接口 / 页面</dt>
                <dd class="mono">
                  {{ log.method ? `${log.method} ${log.path}` : log.path || '—' }}
                </dd>
              </div>
              <div class="detail__row">
                <dt>页面地址</dt>
                <dd class="mono">{{ log.pageUrl || '—' }}</dd>
              </div>
              <div class="detail__row">
                <dt>访问用户</dt>
                <dd>
                  {{ whoOf(log) }}
                  <span v-if="log.userId" class="detail__muted">（ID {{ log.userId }}）</span>
                </dd>
              </div>
              <div v-if="log.conversationId" class="detail__row">
                <dt>会话 ID</dt>
                <dd class="mono">{{ log.conversationId }}</dd>
              </div>
              <div class="detail__row">
                <dt>结果</dt>
                <dd>
                  {{ log.ok ? '成功' : '报错' }}
                  <span class="detail__muted">（HTTP {{ log.statusCode || '—' }}）</span>
                </dd>
              </div>
              <div v-if="log.errorCode" class="detail__row">
                <dt>错误码</dt>
                <dd class="mono">{{ log.errorCode }}</dd>
              </div>
              <div v-if="log.errorMessage" class="detail__row">
                <dt>后端报错</dt>
                <dd class="detail__error-text">{{ log.errorMessage }}</dd>
              </div>
              <div v-if="log.ip" class="detail__row">
                <dt>来源 IP</dt>
                <dd class="mono">{{ log.ip }}</dd>
              </div>
              <div v-if="log.userAgent" class="detail__row">
                <dt>User-Agent</dt>
                <dd class="mono detail__muted">{{ log.userAgent }}</dd>
              </div>
            </dl>

            <div class="detail__block">
              <span class="detail__label">前端输入</span>
              <pre class="detail__code">{{ payloadOf(log.requestPayload, '（无提交内容）') }}</pre>
            </div>

            <div class="detail__block">
              <span class="detail__label">后端返回</span>
              <pre class="detail__code">{{ payloadOf(log.responseBody, '（无返回内容）') }}</pre>
            </div>
          </div>
        </li>
      </ul>

      <!-- 分页 -->
      <nav class="pager" aria-label="日志分页">
        <AppButton
          variant="secondary"
          size="sm"
          :disabled="page <= 1"
          @click="goPage(page - 1)"
        >
          上一页
        </AppButton>
        <span class="pager__info">{{ page }} / {{ totalPages }}</span>
        <AppButton
          variant="secondary"
          size="sm"
          :disabled="page >= totalPages"
          @click="goPage(page + 1)"
        >
          下一页
        </AppButton>
      </nav>
    </template>
  </div>
</template>

<style scoped>
.log-page {
  max-width: 1080px;
  min-height: 100%;
  margin: 0 auto;
  padding: var(--space-6) var(--space-4) var(--space-8);
  background-color: var(--color-bg);
}

.log-page__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
  flex-wrap: wrap;
}

.log-page__title-group {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-width: 0;
}

.log-page__title {
  font-size: 18px;
  font-weight: var(--font-weight-semibold);
  color: var(--color-text-primary);
}

.log-page__count {
  font-size: var(--font-size-micro);
  color: var(--color-text-tertiary);
  font-variant-numeric: tabular-nums;
}

.log-page__hint {
  margin-top: var(--space-2);
  font-size: var(--font-size-micro);
  line-height: var(--line-height-base);
  color: var(--color-text-tertiary);
}

.log-page__hint code {
  padding: 1px 4px;
  font-family: var(--font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  background-color: var(--color-hover);
  border-radius: var(--radius-sm);
}

.log-page__center {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  padding: var(--space-8) 0;
  color: var(--color-text-tertiary);
}

.log-page__center-text {
  font-size: var(--font-size-caption);
}

/* ---------------- 筛选 ---------------- */

.filters {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  flex-wrap: wrap;
  margin-top: var(--space-4);
}

.filters__search {
  flex: 1;
  min-width: 220px;
}

.filters__kinds {
  display: flex;
  gap: var(--space-1);
  padding: 2px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background-color: var(--color-surface);
}

.chip {
  padding: 4px 10px;
  font-size: var(--font-size-micro);
  color: var(--color-text-secondary);
  background: transparent;
  border: none;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: background-color var(--duration-fast) var(--easing-standard),
    color var(--duration-fast) var(--easing-standard);
}

.chip:hover {
  color: var(--color-text-primary);
  background-color: var(--color-hover);
}

.chip.is-active {
  color: var(--color-text-inverse);
  background-color: var(--color-primary);
}

.filters__toggle {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--font-size-caption);
  color: var(--color-text-secondary);
  cursor: pointer;
  user-select: none;
}

.filters__checkbox {
  width: 14px;
  height: 14px;
  accent-color: var(--color-primary);
}

/* ---------------- 列表 ---------------- */

.log-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin-top: var(--space-4);
}

.log-item {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background-color: var(--color-surface);
  overflow: hidden;
  transition: border-color var(--duration-fast) var(--easing-standard);
}

.log-item:hover {
  border-color: var(--color-border-strong);
}

.log-item.is-error {
  border-left: 2px solid var(--color-error);
}

.log-item__head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  padding: var(--space-3);
  text-align: left;
  background: transparent;
  border: none;
  cursor: pointer;
}

.log-item__status {
  flex: none;
  padding: 1px 6px;
  font-size: var(--font-size-micro);
  border-radius: var(--radius-full);
  background-color: var(--color-hover);
  color: var(--color-text-secondary);
}

.log-item__status.is-ok {
  color: var(--color-success);
}

.log-item__status.is-bad {
  color: var(--color-error);
  background-color: var(--color-error-bg);
}

.log-item__action {
  flex: 1;
  min-width: 0;
  font-size: var(--font-size-caption);
  font-weight: var(--font-weight-medium);
  color: var(--color-text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.log-item__kind {
  flex: none;
  font-size: var(--font-size-micro);
  color: var(--color-text-tertiary);
}

.log-item__who {
  flex: none;
  max-width: 120px;
  font-size: var(--font-size-micro);
  color: var(--color-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.log-item__time {
  flex: none;
  font-size: var(--font-size-micro);
  color: var(--color-text-tertiary);
  font-variant-numeric: tabular-nums;
}

.log-item__chevron {
  flex: none;
  color: var(--color-text-tertiary);
  transition: transform var(--duration-fast) var(--easing-standard);
}

.log-item__chevron.is-open {
  transform: rotate(180deg);
}

.log-item__meta {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-wrap: wrap;
  padding: 0 var(--space-3) var(--space-3);
}

.tag {
  padding: 1px 6px;
  font-size: var(--font-size-micro);
  color: var(--color-text-secondary);
  background-color: var(--color-hover);
  border-radius: var(--radius-sm);
}

.tag--method {
  font-weight: var(--font-weight-semibold);
  color: var(--color-text-primary);
}

.tag--path {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
}

.log-item__error {
  margin: 0 var(--space-3) var(--space-3);
  padding: var(--space-2);
  font-size: var(--font-size-caption);
  line-height: var(--line-height-base);
  color: var(--color-error);
  background-color: var(--color-error-bg);
  border-radius: var(--radius-sm);
  word-break: break-word;
}

/* ---------------- 详情 ---------------- */

.detail {
  padding: var(--space-3);
  border-top: 1px solid var(--color-border);
  background-color: var(--color-bg);
}

.detail__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  margin-bottom: var(--space-2);
}

.detail__title {
  font-size: var(--font-size-micro);
  font-weight: var(--font-weight-semibold);
  color: var(--color-text-secondary);
}

.detail__grid {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.detail__row {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
}

.detail__row dt {
  flex: none;
  width: 84px;
  font-size: var(--font-size-micro);
  line-height: var(--line-height-base);
  color: var(--color-text-tertiary);
}

.detail__row dd {
  flex: 1;
  min-width: 0;
  font-size: var(--font-size-caption);
  line-height: var(--line-height-base);
  color: var(--color-text-primary);
  word-break: break-word;
}

.detail__muted {
  color: var(--color-text-tertiary);
}

.detail__error-text {
  color: var(--color-error);
}

.mono {
  font-family: var(--font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: var(--font-size-micro);
}

.detail__block {
  margin-top: var(--space-3);
}

.detail__label {
  display: block;
  margin-bottom: 4px;
  font-size: var(--font-size-micro);
  color: var(--color-text-tertiary);
}

.detail__code {
  max-height: 240px;
  padding: var(--space-2);
  overflow: auto;
  font-family: var(--font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: var(--font-size-micro);
  line-height: var(--line-height-base);
  color: var(--color-text-secondary);
  background-color: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  white-space: pre-wrap;
  word-break: break-word;
}

/* ---------------- 分页 ---------------- */

.pager {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-3);
  margin-top: var(--space-4);
}

.pager__info {
  font-size: var(--font-size-caption);
  color: var(--color-text-secondary);
  font-variant-numeric: tabular-nums;
}

@media (max-width: 767px) {
  .log-page {
    padding: var(--space-4) var(--space-3) var(--space-6);
  }

  .log-item__head {
    flex-wrap: wrap;
  }

  .log-item__action {
    flex-basis: 100%;
    order: 3;
    white-space: normal;
  }

  .log-item__who {
    max-width: 90px;
  }

  .detail__row {
    flex-direction: column;
    gap: 2px;
  }

  .detail__row dt {
    width: auto;
  }
}
</style>
