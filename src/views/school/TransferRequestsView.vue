<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Refresh, Search } from '@element-plus/icons-vue'
import { transferApi } from '../../api'
import type { TransferRequest } from '../../api/types'
import { httpStatusOf } from '../../utils/httpError'
import PageHeader from '../../components/common/PageHeader.vue'
import { PERSON_KIND_LABELS } from '../../config/labels'

const loading = ref(false)
const rows = ref<TransferRequest[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(10)
const filters = reactive({ status: 'PENDING', keyword: '' })
/** 404 表示转校接口尚未上线：页面给出提示，不按空数据处理。 */
const unavailable = ref(false)
const actingId = ref('')

const STATUS_LABELS: Record<TransferRequest['status'], string> = {
  PENDING: '待确认',
  APPROVED: '已迁入',
  REJECTED: '已驳回',
  CANCELED: '已撤回',
}

const TYPE_LABELS: Record<NonNullable<TransferRequest['requestType']>, string> = {
  TRANSFER_IN: '转入 / 调动',
  TRANSFER_OUT: '离校待接收',
}

function statusTagType(status: TransferRequest['status']) {
  if (status === 'APPROVED') return 'success'
  if (status === 'REJECTED') return 'danger'
  if (status === 'PENDING') return 'warning'
  return 'info'
}

/** 表格插槽里的 row 是 any，用函数取值避免直接索引联合类型报错。 */
function statusLabel(status: TransferRequest['status']) {
  return STATUS_LABELS[status] || status
}

function kindText(kinds?: string[]) {
  return (kinds || []).map((kind) => PERSON_KIND_LABELS[kind] || kind).join(' / ')
}

function typeText(row: TransferRequest) {
  return row.requestType ? TYPE_LABELS[row.requestType] : TYPE_LABELS.TRANSFER_IN
}

function materialText(row: TransferRequest) {
  return row.materialHint || kindText(row.personKinds) || '证明材料'
}

async function load() {
  loading.value = true
  try {
    const result = await transferApi.list(
      {
        // 目标学校视角：只列申请迁入本校的转移申请。
        scope: 'incoming',
        status: filters.status || undefined,
        keyword: filters.keyword.trim() || undefined,
        page: page.value,
        pageSize: pageSize.value,
      },
      { silentError: true },
    )
    rows.value = result.items
    total.value = result.total
    unavailable.value = false
  } catch (error) {
    rows.value = []
    total.value = 0
    unavailable.value = httpStatusOf(error) === 404
    if (!unavailable.value) ElMessage.error('转入申请加载失败')
  } finally {
    loading.value = false
  }
}

function search() {
  page.value = 1
  void load()
}

/** 确认转入/离校：服务端会迁移档案归属、账号归属、退出原球队并让档案重新审核。 */
async function approve(row: TransferRequest) {
  const isOut = row.requestType === 'TRANSFER_OUT'
  const actionText = isOut ? '确认离校' : '确认接收'
  const confirmText = isOut
    ? `确认「${row.personName || '该教练员'}」离校待接收？确认后档案归属置空、账号保留但不再挂组织与球队，现役球队任职关系退出。`
    : `确认接收「${row.personName || '该学生'}」迁入本校？确认后人员档案与登录账号一并迁入，原球队关系退出，档案重新审核。`
  try {
    await ElMessageBox.confirm(confirmText, actionText, {
      type: 'warning',
      confirmButtonText: actionText,
      cancelButtonText: '取消',
    })
  } catch {
    return
  }
  actingId.value = row.id
  try {
    await transferApi.approve(row.id, {})
    ElMessage.success(isOut ? '已确认离校，档案进入待接收状态' : '已确认转入，档案已迁移并重新审核')
    await load()
  } catch {
    // 拦截器提示
  } finally {
    actingId.value = ''
  }
}

async function reject(row: TransferRequest) {
  let remark = ''
  try {
    const { value } = await ElMessageBox.prompt(
      `请填写驳回「${row.personName || '该学生'}」转学申请的原因，本人可据此补正后重新申请。`,
      '驳回申请',
      {
        inputType: 'textarea',
        inputValidator: (input: string) => (input && input.trim().length >= 2) || '请填写驳回原因',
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
    await transferApi.reject(row.id, { remark })
    ElMessage.success('已驳回申请')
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
      title="转入申请"
      description="学生升学/转学、教练员调动由本人发起申请，本校确认后人员档案与登录账号一并迁入；确认前请核对学籍、聘用关系与证明材料。"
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
      title="转校申请功能待服务端开通"
      description="后端提供转学/调动申请接口后，本校的转入待办会自动出现在这里。"
    />

    <div class="page-card">
      <div class="toolbar">
        <el-select v-model="filters.status" style="width: 150px" @change="search">
          <el-option label="待确认" value="PENDING" />
          <el-option label="已迁入" value="APPROVED" />
          <el-option label="已驳回" value="REJECTED" />
          <el-option label="已撤回" value="CANCELED" />
          <el-option label="全部状态" value="" />
        </el-select>
        <el-input
          v-model="filters.keyword"
          clearable
          placeholder="搜索人员姓名"
          style="width: 220px"
          @keyup.enter="search"
        />
        <el-button type="primary" :icon="Search" @click="search">查询</el-button>
      </div>

      <el-table v-loading="loading" :data="rows" style="margin-top: 14px">
        <el-table-column label="人员" min-width="160">
          <template #default="{ row }">
            <div>{{ row.personName || '—' }}</div>
            <small v-if="row.personKinds?.length" class="muted">
              {{ kindText(row.personKinds) }}
            </small>
            <small v-if="row.maskedIdNumber" class="muted">{{ row.maskedIdNumber }}</small>
          </template>
        </el-table-column>
        <el-table-column label="类型" width="110">
          <template #default="{ row }">{{ typeText(row) }}</template>
        </el-table-column>
        <el-table-column label="原学校" min-width="150">
          <template #default="{ row }">{{ row.fromSchoolName || '—' }}</template>
        </el-table-column>
        <el-table-column label="目标学校" min-width="150">
          <template #default="{ row }">{{ row.toSchoolName || (row.requestType === 'TRANSFER_OUT' ? '待接收' : '本校') }}</template>
        </el-table-column>
        <el-table-column label="核对材料" min-width="130">
          <template #default="{ row }">{{ materialText(row) }}</template>
        </el-table-column>
        <el-table-column label="转学 / 升学 / 调动原因" min-width="220" show-overflow-tooltip>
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
              <el-button
                type="primary"
                link
                :loading="actingId === row.id"
                @click="approve(row)"
              >
                {{ row.requestType === 'TRANSFER_OUT' ? '确认离校' : '确认转入' }}
              </el-button>
              <el-button type="danger" link :loading="actingId === row.id" @click="reject(row)">
                驳回
              </el-button>
            </template>
            <span v-else class="muted">{{ row.reviewRemark || '—' }}</span>
          </template>
        </el-table-column>
        <template #empty>
          <el-empty
            :description="unavailable ? '接口未开通，暂无转入申请' : '暂无转入申请'"
            :image-size="70"
          />
        </template>
      </el-table>

      <el-pagination
        v-model:current-page="page"
        v-model:page-size="pageSize"
        :total="total"
        layout="total, prev, pager, next"
        style="margin-top: 16px; justify-content: flex-end"
        @current-change="load"
      />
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
