<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Refresh, Stamp } from '@element-plus/icons-vue'
import { correctionApi } from '../../api'
import type { CorrectionField, CorrectionRequest, CorrectionStatus } from '../../api/types'
import { httpStatusOf } from '../../utils/httpError'
import PageHeader from '../../components/common/PageHeader.vue'

const loading = ref(false)
const rows = ref<CorrectionRequest[]>([])
const unavailable = ref(false)
const actingId = ref('')
const filters = reactive({ status: 'PENDING', keyword: '' })

const STATUS_LABELS: Record<CorrectionStatus, string> = {
  PENDING: '待审核',
  APPROVED: '已通过',
  REJECTED: '已驳回',
}

const FIELD_LABELS: Record<CorrectionField, string> = {
  ID_NUMBER: '身份证号',
  REAL_NAME: '姓名',
  EDUCATION: '学历',
  PHONE: '手机号',
}

function fieldLabel(field: CorrectionField) {
  return FIELD_LABELS[field] || field
}

function statusTagType(status: CorrectionStatus) {
  if (status === 'APPROVED') return 'success'
  if (status === 'REJECTED') return 'danger'
  return 'warning'
}

function statusLabel(status: CorrectionStatus) {
  return STATUS_LABELS[status] || status
}

const filteredRows = computed(() =>
  rows.value.filter((row) => {
    const statusMatch = !filters.status || row.status === filters.status
    const keyword = filters.keyword.trim()
    const keywordMatch = !keyword || row.personName?.includes(keyword)
    return statusMatch && keywordMatch
  }),
)

async function load() {
  loading.value = true
  try {
    const result = await correctionApi.list({ scope: 'incoming', page: 1, pageSize: 100 }, { silentError: true })
    rows.value = result.items
    unavailable.value = false
  } catch (error) {
    rows.value = []
    unavailable.value = httpStatusOf(error) === 404
    if (!unavailable.value) ElMessage.error('更正申请加载失败')
  } finally {
    loading.value = false
  }
}

function search() {
  void load()
}

async function approve(row: CorrectionRequest) {
  try {
    await ElMessageBox.confirm(
      `确认通过「${row.personName || '该人员'}」的${fieldLabel(row.field)}更正？通过后新值将回写档案，档案会重新进入审核。`,
      '通过更正申请',
      { type: 'warning', confirmButtonText: '通过', cancelButtonText: '取消' },
    )
  } catch {
    return
  }
  actingId.value = row.id
  try {
    await correctionApi.approve(row.id)
    ElMessage.success('更正申请已通过，档案将重新审核')
    await load()
  } catch {
    // 拦截器提示
  } finally {
    actingId.value = ''
  }
}

async function reject(row: CorrectionRequest) {
  let remark = ''
  try {
    const { value } = await ElMessageBox.prompt(
      `请填写驳回「${row.personName || '该人员'}」${fieldLabel(row.field)}更正申请的意见。`,
      '驳回更正申请',
      {
        inputType: 'textarea',
        inputValidator: (input: string) => (input && input.trim().length >= 2) || '请填写驳回意见',
        confirmButtonText: '驳回',
        cancelButtonText: '取消',
      },
    )
    remark = value.trim()
  } catch {
    return
  }
  actingId.value = row.id
  try {
    await correctionApi.reject(row.id, remark)
    ElMessage.success('已驳回更正申请')
    await load()
  } catch {
    // 拦截器提示
  } finally {
    actingId.value = ''
  }
}

onMounted(load)
</script>

<template>
  <div class="page">
    <PageHeader
      title="信息更正审核"
      description="姓名、学历、手机号、身份证号等字段由本人发起更正申请，审核端核对档案信息与证明材料后生效；通过后回写新值并重新进入审核。"
    >
      <template #actions>
        <el-button :icon="Refresh" @click="load">刷新</el-button>
      </template>
    </PageHeader>

    <el-alert
      v-if="unavailable"
      type="info"
      :closable="false"
      show-icon
      title="信息更正审核功能待服务端开通"
      description="后端提供更正申请审核接口后，待办会自动出现在这里。"
    />

    <div class="page-card">
      <div class="toolbar">
        <el-select v-model="filters.status" style="width: 150px" @change="search">
          <el-option label="待审核" value="PENDING" />
          <el-option label="已通过" value="APPROVED" />
          <el-option label="已驳回" value="REJECTED" />
          <el-option label="全部状态" value="" />
        </el-select>
        <el-input
          v-model="filters.keyword"
          clearable
          placeholder="搜索人员姓名"
          style="width: 220px"
          @keyup.enter="search"
        />
        <el-button type="primary" :icon="Stamp" @click="search">查询</el-button>
      </div>

      <el-table v-loading="loading" :data="filteredRows" style="margin-top: 14px">
        <el-table-column label="人员" min-width="160">
          <template #default="{ row }">{{ row.personName || '—' }}</template>
        </el-table-column>
        <el-table-column label="更正字段" width="120">
          <template #default="{ row }">{{ fieldLabel(row.field) }}</template>
        </el-table-column>
        <el-table-column label="更正内容（脱敏）" min-width="200">
          <template #default="{ row }">
            <span>{{ row.oldValue || '未登记' }}</span>
            <span class="muted"> → </span>
            <span>{{ row.newValueMasked || '待审核' }}</span>
          </template>
        </el-table-column>
        <el-table-column label="申请原因" min-width="220" show-overflow-tooltip>
          <template #default="{ row }">{{ row.reason }}</template>
        </el-table-column>
        <el-table-column label="申请时间" width="120">
          <template #default="{ row }">{{ (row.createdAt || '').slice(0, 10) }}</template>
        </el-table-column>
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag :type="statusTagType(row.status)" effect="plain" size="small">
              {{ statusLabel(row.status) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="170" fixed="right">
          <template #default="{ row }">
            <template v-if="row.status === 'PENDING'">
              <el-button type="primary" link :loading="actingId === row.id" @click="approve(row)">通过</el-button>
              <el-button type="danger" link :loading="actingId === row.id" @click="reject(row)">驳回</el-button>
            </template>
            <span v-else class="muted">{{ row.reviewRemark || '—' }}</span>
          </template>
        </el-table-column>
        <template #empty>
          <el-empty :description="unavailable ? '接口未开通，暂无更正申请' : '暂无更正申请'" :image-size="70" />
        </template>
      </el-table>
    </div>
  </div>
</template>

<style scoped>
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.muted {
  color: var(--ink-400);
  font-size: 11px;
}
</style>
