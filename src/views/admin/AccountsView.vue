<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import dayjs from 'dayjs'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  Delete,
  Download,
  Edit,
  Key,
  Link,
  Plus,
  Refresh,
  Search,
  Switch,
  UploadFilled,
} from '@element-plus/icons-vue'
import { accountApi, orgApi, personApi, teamApi } from '../../api'
import { http } from '../../api/http'
import type {
  Account,
  InviteBatchRow,
  Organization,
  Person,
  RoleCode,
  Team,
} from '../../api/types'
import { educationLabel, ROLE_LABELS } from '../../config/labels'
import { useAuthStore } from '../../stores/auth'
import { toCsv } from '../../utils/csv'
import { accountOrgTypes, accountPolicyRoles, roleFitsOrg } from '../../utils/roles'
import PageHeader from '../../components/common/PageHeader.vue'
import StatCard from '../../components/common/StatCard.vue'
import PaginationBar from '../../components/common/PaginationBar.vue'
import FilterBar from '../../components/common/FilterBar.vue'

const auth = useAuthStore()
const ACCOUNT_MANAGER_ROLES: RoleCode[] = ['ADMIN', 'PROVINCE_REVIEWER', 'CITY', 'UNIVERSITY']
/** 邀请只能挂在组织树中的学校或球队节点。 */
const INVITATION_ORG_TYPES: Array<Organization['orgType']> = ['SCHOOL', 'UNIVERSITY', 'TEAM']
const ORG_TYPE_LABELS: Record<Organization['orgType'], string> = {
  PROVINCE: '省级',
  CITY: '市州',
  SCHOOL: '学校',
  UNIVERSITY: '学校',
  TEAM: '球队',
}

const canInvite = computed(() =>
  ACCOUNT_MANAGER_ROLES.some((role) => auth.roles.includes(role)),
)
const canReset = computed(
  () => auth.isAdmin || auth.roles.includes('PROVINCE_REVIEWER'),
)
const canDelete = canReset

const roleOptions = Object.entries(ROLE_LABELS)
  .filter(([value]) => auth.isAdmin || value !== 'ADMIN')
  .map(([value, label]) => ({ value, label }))
const grantableRoles = computed(() => accountPolicyRoles(auth.roles))
const createRoleOptions = computed(() =>
  roleOptions.filter((option) => grantableRoles.value.has(option.value as RoleCode)),
)
const canCreate = computed(
  () => canInvite.value && createRoleOptions.value.length > 0,
)

const defaultRole = (): RoleCode => (auth.isAdmin ? 'TEAM' : 'ATHLETE')

function orgLabel(row: Account) {
  if (row.orgName) return row.orgName
  return orgs.value.find((org) => org.id === row.orgId)?.name || row.orgId || '—'
}

function manageDeniedReason(row: Account) {
  if (row.id === auth.user?.accountId) return '不能对本账号执行该操作'
  if (row.roles.some((role) => !grantableRoles.value.has(role))) {
    return '不能操作同级或更高权限的账号'
  }
  return ''
}

function canManageRow(row: Account) {
  return !manageDeniedReason(row)
}

function ensureManageable(row: Account) {
  const reason = manageDeniedReason(row)
  if (reason) ElMessage.warning(reason)
  return !reason
}

const loading = ref(false)
const rows = ref<Account[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(10)
const filters = reactive({ keyword: '', role: '' })
const orgs = ref<Organization[]>([])
const teams = ref<Team[]>([])

const dialogVisible = ref(false)
const editingId = ref<string | null>(null)
const ownOrgTypes = computed(() => accountOrgTypes(auth.roles))
/** 当前账号可见组织节点的类型集合；学校端组织列表开放后含下属球队（TEAM）节点。 */
const availableOrgTypes = computed(
  () => new Set<Organization['orgType']>(orgs.value.map((org) => org.orgType)),
)
/** 本校球队对应的组织节点：球队组织 code 即球队 teamNo。 */
const teamOrgOptions = computed(() =>
  orgs.value.filter((org) => org.enabled && org.orgType === 'TEAM'),
)
function teamOrgLabel(org: Organization) {
  return teams.value.find((team) => team.teamNo && team.teamNo === org.code)?.name || org.name
}
/** 选择球队组织后自动绑定球队，避免账号只有组织归属却没有球队。 */
function syncTeamBinding() {
  const org = orgs.value.find((item) => item.id === form.orgId)
  if (!org || org.orgType !== 'TEAM') return
  const team = teams.value.find((item) => item.teamNo && item.teamNo === org.code)
  if (team) form.teamIds = [team.id]
}

/**
 * 非管理员建号时机构固定为本人所属节点，不能选择下级组织。
 * 角色要求的组织类型与本人机构不一致时，后端会返回 400，这里提前禁用。
 * 学校端组织列表开放后可看到本校球队节点（TEAM），此时允许为本校球队建号。
 * 编辑既有账号不受影响：目标账号可位于下级组织。
 */
function roleBlocked(role: RoleCode) {
  if (auth.isAdmin || editingId.value) return false
  const types = availableOrgTypes.value
  return !roleFitsOrg(role, types.size ? types : ownOrgTypes.value)
}
const editingRow = ref<Account | null>(null)
const saving = ref(false)
const inviteVisible = ref(false)
const inviteLoading = ref(false)
const inviteInfo = ref<{ registrationToken: string; expiresAt: string } | null>(null)
const inviteLink = computed(() =>
  inviteInfo.value
    ? `${window.location.origin}/register?token=${encodeURIComponent(inviteInfo.value.registrationToken)}`
    : '',
)
const inviteForm = reactive({
  kind: 'ATHLETE' as 'ATHLETE' | 'COACH',
  orgId: '',
  personId: '',
})
const personOptions = ref<Person[]>([])
const personLoading = ref(false)
const form = reactive({
  username: '',
  displayName: '',
  password: '',
  roles: ['TEAM'] as RoleCode[],
  orgId: '',
  teamIds: [] as string[],
  personId: '',
  /** 绑定人员时的身份校验：身份证后四位或手机号任一匹配档案。 */
  verifyIdCardLast4: '',
  verifyPhone: '',
  enabled: true,
})

const batchVisible = ref(false)
const batchFileInput = ref<HTMLInputElement>()
const batchFile = ref<File | null>(null)
const batchLoading = ref(false)
const batchOrgId = ref('')
const batchExpiresMinutes = ref(1440)
const batchSummary = ref<{ total: number; success: number; failure: number } | null>(null)
const batchRows = ref<InviteBatchRow[]>([])
const batchCsvBlob = ref<Blob | null>(null)
const batchCsvName = ref('')
const templateUrl = `${import.meta.env.BASE_URL}templates/invitation-batch-template.xlsx`

const ownOrgId = computed(() => auth.user?.orgId || '')
/** /me 不返回 orgName；学校端用本校球队的 schoolName 补全组织显示名。 */
const ownOrgName = computed(
  () =>
    auth.user?.orgName ||
    orgs.value.find((org) => org.id === ownOrgId.value)?.name ||
    '本机构',
)
const formOrgLabel = computed(() => {
  if (auth.isAdmin) return ''
  if (editingRow.value) return editingRow.value.orgName || editingRow.value.orgId || ownOrgName.value
  return ownOrgName.value
})

/** 管理员可按组织树选择；学校端只能使用本人所属学校节点。 */
const inviteOrgOptions = computed(() =>
  orgs.value.filter((org) => INVITATION_ORG_TYPES.includes(org.orgType)),
)
const canUseOwnOrgForInvite = computed(
  () => !auth.isAdmin && auth.roles.includes('UNIVERSITY'),
)
/** 人员档案权限与后端一致：ADMIN 全局、UNIVERSITY 本校；省审核员无人员数据权限。 */
const canOpenPeople = computed(
  () => auth.isAdmin || auth.isUniversity,
)
const selectedInvitePerson = computed(() =>
  personOptions.value.find((person) => person.id === inviteForm.personId),
)
/** 受邀身份必须是人员档案已具备的身份，避免运动员邀请绑定教练档案。 */
const invitePersonKindMismatch = computed(() => {
  const person = selectedInvitePerson.value
  return Boolean(person && !person.kinds.includes(inviteForm.kind))
})
const isPlayerAccount = (row: Account) =>
  row.roles.some((role) => role === 'ATHLETE' || role === 'COACH')
/**
 * 后端 /accounts?unbound=true 统计全部无档案运动员/教练账号（受当前账号数据范围限制）。
 * 单独取一次总数，避免提示只覆盖当前页而漏掉需要治理的账号。
 */
const unboundTotal = ref(0)
/** 运动员/教练账号的个人中心直接读取人员档案，因此建号前必须完成绑定。 */
const playerRoleSelection = computed(() =>
  form.roles.filter((role) => role === 'ATHLETE' || role === 'COACH'),
)
const selectedFormPerson = computed(() =>
  personOptions.value.find((person) => person.id === form.personId),
)
const personKindMismatch = computed(() => {
  const person = selectedFormPerson.value
  const required = playerRoleSelection.value
  if (!person || !required.length) return false
  return !required.some((role) => person.kinds.includes(role as 'ATHLETE' | 'COACH'))
})
/** 只有新增绑定/换绑人员才需要身份校验；编辑其他字段不重复要求。 */
const needIdentityProof = computed(
  () => Boolean(form.personId) && form.personId !== (editingRow.value?.personId || ''),
)
const selectedFormPersonMeta = computed(() => {
  const person = selectedFormPerson.value
  if (!person) return ''
  const gender =
    person.gender === 'MALE' ? '男' : person.gender === 'FEMALE' ? '女' : person.gender === 'UNSPECIFIED' ? '未说明' : ''
  return [
    gender,
    person.birthDate ? `出生 ${person.birthDate}` : '',
    `学历 ${educationLabel(person.education)}`,
    person.schoolName || '',
  ]
    .filter(Boolean)
    .join(' · ')
})
const inviteOrgLabel = computed(() => {
  if (selectedInvitePerson.value?.schoolName) return selectedInvitePerson.value.schoolName
  const org = orgs.value.find((item) => item.id === inviteForm.orgId)
  if (org) return org.name
  if (inviteForm.orgId && inviteForm.orgId === ownOrgId.value) return ownOrgName.value
  return inviteForm.orgId || '未选择'
})
const batchFallbackOrgLabel = computed(() =>
  canUseOwnOrgForInvite.value ? ownOrgName.value : '按名单组织编码逐行匹配',
)

const enabledCount = computed(() => rows.value.filter((row) => row.enabled).length)
const disabledCount = computed(() => rows.value.filter((row) => !row.enabled).length)
const roleKinds = computed(() => new Set(rows.value.flatMap((row) => row.roles)).size)
const batchFailureRows = computed(() => batchRows.value.filter((row) => row.status !== 'OK'))

async function load() {
  loading.value = true
  try {
    const [res, unbound] = await Promise.all([
      accountApi.list({
        page: page.value,
        pageSize: pageSize.value,
        username: filters.keyword || undefined,
        role: filters.role || undefined,
      }),
      // 只取 total；失败不影响账号列表
      accountApi.list({ unbound: true, page: 1, pageSize: 1 }).catch(() => null),
    ])
    unboundTotal.value = unbound?.total ?? 0
    rows.value = res.items
    total.value = res.total
  } catch {
    rows.value = []
  } finally {
    loading.value = false
  }
}

async function loadBase() {
  // 组织列表按账号数据范围返回子树：管理员全量，学校端为本校及下属球队节点。
  // 后端未放开组织读取权限时静默失败，学校端退回仅本人学校节点，不影响其他功能。
  const requests: Promise<unknown>[] = [
    orgApi.list({ page: 1, pageSize: 500 }, { silentError: true }),
    teamApi.list({ page: 1, pageSize: 300 }),
  ]
  const [orgRes, teamRes] = await Promise.allSettled(requests)
  orgs.value =
    orgRes.status === 'fulfilled' && orgRes.value
      ? (orgRes.value as { items: Organization[] }).items
      : []
  teams.value =
    teamRes.status === 'fulfilled'
      ? (teamRes.value as { items: Team[] }).items
      : []
  // 学校端拿不到组织树时，用本校球队的 schoolName 合成本人组织，
  // 让账号表、邀请与建号表单显示学校名称而不是组织 ID。
  if (
    !auth.isAdmin &&
    auth.roles.includes('UNIVERSITY') &&
    ownOrgId.value &&
    !orgs.value.some((org) => org.id === ownOrgId.value)
  ) {
    orgs.value = [
      {
        id: ownOrgId.value,
        name:
          auth.user?.orgName ||
          teams.value.find((team) => team.schoolName)?.schoolName ||
          '本校',
        orgType: 'UNIVERSITY',
        code: '',
        enabled: true,
        version: 0,
      },
    ]
  }
}

function search() {
  page.value = 1
  load()
}

function personLabel(person: Person) {
  return [person.realName, person.maskedIdNumber].filter(Boolean).join(' · ')
}

function roleLabel(kind: string) {
  return ROLE_LABELS[kind as RoleCode] || kind
}

async function searchPersons(keyword: string) {
  // 人员检索按当前账号的组织子树过滤；市州/学校只能检索本校及下级人员。
  personLoading.value = true
  try {
    const res = await personApi.list({
      page: 1,
      pageSize: 20,
      keyword: keyword.trim() || undefined,
    })
    personOptions.value = res.items
  } catch {
    personOptions.value = []
  } finally {
    personLoading.value = false
  }
}

/** 编辑旧账号时把已绑定人员补进选项，避免下拉只显示一个裸 ID。 */
async function ensurePersonOption(personId?: string) {
  if (!personId || personOptions.value.some((person) => person.id === personId)) return
  try {
    const person = await personApi.get(personId)
    personOptions.value = [person, ...personOptions.value]
  } catch {
    // 人员已删除或无权限时保留原 personId，不阻断编辑
  }
}

function openCreate() {
  editingId.value = null
  editingRow.value = null
  Object.assign(form, {
    username: '',
    displayName: '',
    password: '',
    roles: [defaultRole()],
    // 非管理员只能在本机构建号，机构由后端数据范围兜底。
    orgId: auth.isAdmin ? '' : ownOrgId.value,
    teamIds: [],
    personId: '',
    verifyIdCardLast4: '',
    verifyPhone: '',
    enabled: true,
  })
  dialogVisible.value = true
}

function openEdit(row: Account) {
  if (!ensureManageable(row)) return
  editingId.value = row.id
  editingRow.value = row
  Object.assign(form, {
    username: row.username,
    displayName: row.displayName,
    password: '',
    roles: [...row.roles],
    orgId: row.orgId || '',
    teamIds: [...(row.teamIds || [])],
    personId: row.personId || '',
    verifyIdCardLast4: '',
    verifyPhone: '',
    enabled: row.enabled,
  })
  void ensurePersonOption(row.personId)
  dialogVisible.value = true
}

/** PUT 为整份替换：未提交的可选字段会被清空，因此编辑/启停都必须带全字段与 version。 */
function accountPayload(row: Account) {
  return {
    username: row.username,
    displayName: row.displayName,
    roles: [...row.roles],
    orgId: row.orgId,
    teamIds: [...(row.teamIds || [])],
    ...(row.personId ? { personId: row.personId } : {}),
    enabled: row.enabled,
    version: row.version,
  }
}

async function save() {
  if (!form.username.trim()) return ElMessage.warning('请填写登录账号')
  if (!form.displayName.trim()) return ElMessage.warning('请填写账号名称')
  if (!editingId.value && form.password.length < 8) {
    return ElMessage.warning('请设置不少于 8 位的初始密码，否则该账号无法登录')
  }
  if (!form.roles.length) return ElMessage.warning('请至少选择一个角色')
  if (form.roles.some((role) => !grantableRoles.value.has(role))) {
    return ElMessage.warning('无权授予所选角色')
  }
  if (form.roles.some((role) => roleBlocked(role))) {
    return ElMessage.warning('所选角色需要绑定下级组织，当前账号只能在本机构建号')
  }
  if (playerRoleSelection.value.length && !form.personId) {
    return ElMessage.warning('运动员 / 教练账号必须关联人员档案，否则个人资料与证明材料无法读取')
  }
  if (personKindMismatch.value) {
    return ElMessage.warning('所选人员档案的身份类型与账号角色不一致，请改选运动员或教练员档案')
  }
  if (needIdentityProof.value && !form.verifyIdCardLast4.trim() && !form.verifyPhone.trim()) {
    return ElMessage.warning('绑定人员需填写身份证后四位或手机号，确认不是绑错人')
  }
  if (!auth.isAdmin && !form.orgId) form.orgId = ownOrgId.value
  if (!form.orgId) {
    return ElMessage.warning(auth.isAdmin ? '请选择所属机构' : '当前账号未绑定机构，无法建号')
  }
  // 球队账号必须绑定球队组织节点，学校端不能把 TEAM 角色挂在学校节点上。
  if (form.roles.includes('TEAM')) {
    const org = orgs.value.find((item) => item.id === form.orgId)
    if (org && org.orgType !== 'TEAM') {
      return ElMessage.warning('球队账号需选择本校球队对应的组织')
    }
    syncTeamBinding()
  }
  saving.value = true
  try {
    if (editingId.value && editingRow.value) {
      await accountApi.update(editingId.value, {
        ...accountPayload(editingRow.value),
        displayName: form.displayName,
        roles: [...form.roles],
        orgId: form.orgId,
        teamIds: [...form.teamIds],
        personId: form.personId || undefined,
        ...(needIdentityProof.value
          ? {
              verifyIdCardLast4: form.verifyIdCardLast4.trim(),
              verifyPhone: form.verifyPhone.trim(),
            }
          : {}),
        enabled: form.enabled,
      })
      ElMessage.success('账号已更新')
    } else {
      await accountApi.create({
        username: form.username,
        displayName: form.displayName,
        password: form.password,
        roles: [...form.roles],
        orgId: form.orgId,
        teamIds: [...form.teamIds],
        personId: form.personId || undefined,
        ...(needIdentityProof.value
          ? {
              verifyIdCardLast4: form.verifyIdCardLast4.trim(),
              verifyPhone: form.verifyPhone.trim(),
            }
          : {}),
        enabled: form.enabled,
      })
      ElMessage.success('账号已创建，请把初始密码告知使用人，首次登录需修改')
    }
    dialogVisible.value = false
    await load()
  } catch {
    // 拦截器提示
  } finally {
    saving.value = false
  }
}

async function toggleEnabled(row: Account) {
  if (!ensureManageable(row)) return
  if (!row.orgId) return ElMessage.warning('该账号未绑定机构，无法修改状态')
  try {
    await accountApi.update(row.id, { ...accountPayload(row), enabled: !row.enabled })
    ElMessage.success(row.enabled ? '账号已停用' : '账号已启用')
    await load()
  } catch {
    // 拦截器提示
  }
}

async function resetPassword(row: Account) {
  if (!ensureManageable(row)) return
  try {
    const { value } = await ElMessageBox.prompt(
      `为「${row.displayName}」设置新的登录密码，重置后该账号现有登录状态将失效。`,
      '重置密码',
      {
        confirmButtonText: '确认重置',
        cancelButtonText: '取消',
        inputType: 'password',
        inputPlaceholder: '至少 8 位',
        inputValidator: (val) => (val && val.length >= 8 ? true : '密码至少 8 位'),
      },
    )
    await accountApi.resetPassword(row.id, {
      version: row.version,
      newPassword: value,
      forceChangeOnNextLogin: true,
    })
    ElMessage.success('密码已重置，该账号下次登录需修改密码')
    await load()
  } catch {
    // 取消
  }
}

async function removeAccount(row: Account) {
  if (!ensureManageable(row)) return
  try {
    await ElMessageBox.confirm(`确认删除账号「${row.username}」？删除后无法登录系统。`, '删除账号', {
      confirmButtonText: '删除',
      cancelButtonText: '取消',
      type: 'warning',
    })
    await accountApi.remove(row.id, row.version)
    ElMessage.success('账号已删除')
    await load()
  } catch {
    // 取消
  }
}

function invite() {
  inviteVisible.value = true
  inviteInfo.value = null
  inviteLoading.value = false
  inviteForm.kind = 'ATHLETE'
  inviteForm.orgId = auth.isAdmin
    ? ''
    : canUseOwnOrgForInvite.value
      ? ownOrgId.value
      : ''
  inviteForm.personId = ''
}

function onInvitePersonChange() {
  const person = selectedInvitePerson.value
  if (!person) {
    inviteForm.orgId = auth.isAdmin
      ? ''
      : canUseOwnOrgForInvite.value
        ? ownOrgId.value
        : ''
    return
  }
  if (!person.schoolOrgId) {
    if (!auth.isAdmin) {
      inviteForm.orgId = canUseOwnOrgForInvite.value ? ownOrgId.value : ''
      ElMessage.warning('该人员未登记所属学校，无法发放邀请')
    }
    return
  }
  const current = orgs.value.find((org) => org.id === inviteForm.orgId)
  // 管理员可保留已选的球队节点；其余情况按人员所属学校自动对齐。
  if (!auth.isAdmin || !current || current.orgType !== 'TEAM') {
    inviteForm.orgId = person.schoolOrgId
  }
}

function validateInviteOrg(person?: Person) {
  if (!person?.schoolOrgId) return true
  const org = orgs.value.find((item) => item.id === inviteForm.orgId)
  if (!org) return true
  if (!INVITATION_ORG_TYPES.includes(org.orgType)) {
    ElMessage.warning('邀请只能挂学校或球队组织')
    return false
  }
  const matches =
    org.orgType === 'TEAM' ? org.parentId === person.schoolOrgId : org.id === person.schoolOrgId
  if (!matches) {
    ElMessage.warning('人员所属学校与邀请组织不一致')
    return false
  }
  return true
}

async function generateInvite() {
  const person = selectedInvitePerson.value
  // 前端先收紧规则：注册后账号必须绑定人员档案，避免产生无档案账号。
  if (!person) {
    return ElMessage.warning('请选择人员档案；未建档人员请先在「人员管理」建档')
  }
  if (!person.kinds.includes(inviteForm.kind)) {
    return ElMessage.warning('所选人员档案的身份与受邀身份不一致，请改选档案或切换受邀身份')
  }
  if (!person.schoolOrgId) {
    return ElMessage.warning('该人员未登记所属学校，无法发放邀请')
  }
  if (person?.schoolOrgId) {
    const current = orgs.value.find((org) => org.id === inviteForm.orgId)
    if (!auth.isAdmin || !current || current.orgType !== 'TEAM') {
      inviteForm.orgId = person.schoolOrgId
    }
  }
  if (!inviteForm.orgId) {
    return ElMessage.warning(
      auth.isAdmin || canUseOwnOrgForInvite.value
        ? '请选择受邀人员所属学校或球队'
        : '省/市州账号请先选择人员档案，系统将按人员所属学校匹配邀请组织',
    )
  }
  if (!validateInviteOrg(person)) return
  inviteLoading.value = true
  try {
    inviteInfo.value = await accountApi.invite({
      kind: inviteForm.kind,
      orgId: inviteForm.orgId,
      personId: person.id,
      expiresInMinutes: 1440,
    })
  } catch {
    // 拦截器提示
  } finally {
    inviteLoading.value = false
  }
}

async function copyText(text: string, success: string) {
  try {
    await navigator.clipboard.writeText(text)
    ElMessage.success(success)
  } catch {
    ElMessage.warning('复制失败，请手动选择文本')
  }
}

function copyToken() {
  if (!inviteInfo.value) return
  copyText(inviteInfo.value.registrationToken, '注册令牌已复制')
}

function copyLink() {
  if (!inviteLink.value) return
  copyText(inviteLink.value, '注册链接已复制')
}

/* ---------------------------------------------------------------- 批量邀请 */

function openBatch() {
  batchVisible.value = true
  batchFile.value = null
  batchLoading.value = false
  batchOrgId.value = auth.isAdmin
    ? ''
    : canUseOwnOrgForInvite.value
      ? ownOrgId.value
      : ''
  batchExpiresMinutes.value = 1440
  batchSummary.value = null
  batchRows.value = []
  batchCsvBlob.value = null
  batchCsvName.value = ''
  if (batchFileInput.value) batchFileInput.value.value = ''
}

function pickBatchFile() {
  batchFileInput.value?.click()
}

function onBatchFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (!file.name.toLowerCase().endsWith('.xlsx')) {
    return ElMessage.warning('仅支持 .xlsx 文件，请使用模板填写')
  }
  if (file.size > 5 * 1024 * 1024) {
    return ElMessage.warning('文件不能超过 5MB')
  }
  batchFile.value = file
}

function clearBatchFile() {
  batchFile.value = null
  if (batchFileInput.value) batchFileInput.value.value = ''
}

function batchFieldErrors(row: InviteBatchRow) {
  return (row.fieldErrors || [])
    .map((item) => [item.field, item.reason].filter(Boolean).join('：'))
    .filter(Boolean)
    .join('；')
}

function batchRowReason(row: InviteBatchRow) {
  return [row.error, batchFieldErrors(row)].filter(Boolean).join('；')
}

/** 接口返回逐行 JSON；明文凭证只在此次响应中，前端立即生成 CSV 供下载。 */
function buildBatchCsvBlob(rows: InviteBatchRow[]) {
  const csv = toCsv([
    ['序号', '姓名', '证件号', '角色', '组织编码', '状态', '邀请凭证', '过期时间', '失败原因'],
    ...rows.map((row) => [
      row.rowNo,
      row.realName,
      row.maskedIdNumber || '',
      row.kind,
      row.orgCode,
      row.status,
      row.registrationToken || '',
      row.expiresAt || '',
      batchRowReason(row),
    ]),
  ])
  // UTF-8 BOM：Excel 双击打开不乱码
  return new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' })
}

async function submitBatch() {
  if (!batchFile.value) return ElMessage.warning('请先选择名单文件')
  const confirmed = await ElMessageBox.confirm(
    '将立即为名单内已建档人员签发一次性注册邀请，未建档或信息不符的行会失败。签发后请立即分发导出的 CSV，凭证不会再次显示。',
    '批量签发邀请',
    {
      confirmButtonText: '上传并签发',
      cancelButtonText: '取消',
      type: 'warning',
    },
  )
    .then(() => true)
    .catch(() => false)
  if (!confirmed) return

  batchLoading.value = true
  batchSummary.value = null
  batchRows.value = []
  batchCsvBlob.value = null
  batchCsvName.value = ''
  try {
    const result = await accountApi.inviteBatch(batchFile.value, {
      orgId: batchOrgId.value || undefined,
      expiresInMinutes: batchExpiresMinutes.value,
    })
    const resultRows = result.rows || []
    const success = result.successCount ?? resultRows.filter((row) => row.status === 'OK').length
    const failure = result.failureCount ?? resultRows.length - success
    batchRows.value = resultRows
    batchSummary.value = { total: result.total ?? resultRows.length, success, failure }
    const blob = buildBatchCsvBlob(resultRows)
    batchCsvBlob.value = blob
    batchCsvName.value = `批量邀请-${dayjs().format('YYYYMMDD-HHmmss')}.csv`
    http.saveBlob(blob, batchCsvName.value)
    if (failure > 0) {
      ElMessage.warning(`已签发 ${success} 条，${failure} 条失败，失败原因见下方列表与导出 CSV`)
    } else {
      ElMessage.success(`已签发 ${success} 条邀请，凭证已随 CSV 下载`)
    }
    await load()
  } catch {
    // 拦截器已提示；文件/名单错误由后端返回具体原因
  } finally {
    batchLoading.value = false
  }
}

function downloadBatchCsv() {
  if (!batchCsvBlob.value) return
  http.saveBlob(batchCsvBlob.value, batchCsvName.value)
}

onMounted(() => {
  load()
  loadBase()
  void searchPersons('')
})
</script>

<template>
  <div class="page">
    <PageHeader
      title="参赛账号"
      description="统一管理各端登录账号与角色授权，支持 Excel 批量签发注册邀请。角色决定侧边栏可见范围，球队账号可额外绑定具体球队。"
    >
      <template #actions>
        <el-button :icon="Refresh" @click="load">刷新</el-button>
        <el-button v-if="canInvite" :icon="Link" @click="invite">单个邀请</el-button>
        <el-button v-if="canInvite" :icon="UploadFilled" @click="openBatch">批量邀请</el-button>
        <el-button v-if="canCreate" type="primary" :icon="Plus" @click="openCreate">新建账号</el-button>
      </template>
    </PageHeader>

    <el-alert
      v-if="!auth.isAdmin"
      class="scope-alert"
      type="info"
      :closable="false"
      show-icon
      title="当前仅显示本机构及下级账号"
      description="只能授予角色策略允许的角色；本账号、同级或更高权限账号不可操作。人员检索与邀请发放同样受组织数据范围限制。"
    />
    <el-alert
      v-if="unboundTotal"
      class="scope-alert"
      type="warning"
      :closable="false"
      show-icon
      :title="`本数据范围内有 ${unboundTotal} 个运动员 / 教练账号未绑定人员档案`"
      description="这类账号无法读取个人资料与证明材料，也无法从人员档案追溯身份。请点击行内「补绑」关联档案；人员记录不存在时先到人员管理建档。"
    />

    <div class="stat-grid">
      <StatCard label="账号总数" :value="total" hint="当前筛选范围" :icon="Key" tone="green" />
      <StatCard label="启用中" :value="enabledCount" hint="当前页统计" :icon="Key" tone="lime" />
      <StatCard label="已停用" :value="disabledCount" hint="不可登录" :icon="Key" tone="amber" />
      <StatCard label="角色类型" :value="roleKinds" hint="当前页覆盖" :icon="Key" tone="blue" />
    </div>

    <section class="page-card">
      <FilterBar :summary="'共 ' + total + ' 个账号'">
        <el-input
          v-model="filters.keyword"
          placeholder="账号 / 名称"
          :prefix-icon="Search"
          clearable
          style="width: 220px"
          @keyup.enter="search"
          @clear="search"
        />
        <el-select v-model="filters.role" placeholder="全部角色" clearable @change="search">
          <el-option v-for="role in roleOptions" :key="role.value" :label="role.label" :value="role.value" />
        </el-select>
        <el-button type="primary" plain @click="search">查询</el-button>
      </FilterBar>

      <el-table v-loading="loading" :data="rows" style="width: 100%">
        <el-table-column label="账号" min-width="180">
          <template #default="{ row }">
            <div class="account-cell">
              <span class="account-cell__avatar">{{ (row.displayName || row.username).slice(0, 1) }}</span>
              <div>
                <strong>{{ row.displayName }}</strong>
                <small>{{ row.username }}</small>
                <small class="account-cell__login">
                  {{ row.lastLoginAt ? `最近登录 ${dayjs(row.lastLoginAt).format('MM-DD HH:mm')}` : '从未登录' }}
                </small>
              </div>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="角色" min-width="130">
          <template #default="{ row }">
            <el-tag v-for="role in row.roles" :key="role" size="small" effect="plain" class="role-tag">
              {{ ROLE_LABELS[role as RoleCode] || role }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="orgName" label="所属机构" min-width="130">
          <template #default="{ row }">{{ orgLabel(row) }}</template>
        </el-table-column>
        <el-table-column label="人员档案" width="96" align="center">
          <template #default="{ row }">
            <el-tag
              :type="row.personId ? 'success' : isPlayerAccount(row) ? 'warning' : 'info'"
              size="small"
              effect="plain"
            >
              {{ row.personId ? '已绑定' : '未绑定' }}
            </el-tag>
            <el-button
              v-if="isPlayerAccount(row) && !row.personId && canManageRow(row)"
              link
              type="primary"
              size="small"
              @click="openEdit(row)"
            >
              补绑
            </el-button>
            <div class="muted account-cell__login">球队 {{ row.teamIds?.length || 0 }}</div>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="76">
          <template #default="{ row }">
            <el-tag :type="row.enabled ? 'success' : 'info'" size="small" effect="plain">
              {{ row.enabled ? '启用' : '停用' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="164" align="right" class-name="table-actions-cell">
          <template #default="{ row }">
            <div v-if="canManageRow(row)" class="table-actions">
              <el-tooltip content="编辑账号" placement="top">
                <el-button size="small" circle :icon="Edit" @click="openEdit(row)" />
              </el-tooltip>
              <el-tooltip v-if="canReset" content="重置密码" placement="top">
                <el-button size="small" circle :icon="Key" @click="resetPassword(row)" />
              </el-tooltip>
              <el-tooltip :content="row.enabled ? '停用账号' : '启用账号'" placement="top">
                <el-button
                  size="small"
                  circle
                  :type="row.enabled ? 'info' : 'success'"
                  :icon="Switch"
                  @click="toggleEnabled(row)"
                />
              </el-tooltip>
              <el-tooltip v-if="canDelete" content="删除账号" placement="top">
                <el-button size="small" circle type="danger" :icon="Delete" @click="removeAccount(row)" />
              </el-tooltip>
            </div>
            <span v-else class="muted">{{ manageDeniedReason(row) || '无权操作' }}</span>
          </template>
        </el-table-column>
      </el-table>

      <PaginationBar
        v-model:page="page"
        v-model:page-size="pageSize"
        :total="total"
        @current-change="load"
        @size-change="search"
      />
    </section>

    <el-dialog v-model="dialogVisible" :title="editingId ? '编辑账号' : '新建账号'" width="620px">
      <el-form :model="form" label-position="top">
        <div class="form-grid">
          <el-form-item label="登录账号" required>
            <el-input v-model="form.username" :disabled="Boolean(editingId)" placeholder="字母 / 数字 / 下划线" />
          </el-form-item>
          <el-form-item label="账号名称" required>
            <el-input v-model="form.displayName" placeholder="如：成都七中领队" />
          </el-form-item>
        </div>
        <el-form-item v-if="!editingId" label="初始密码" required>
          <el-input
            v-model="form.password"
            type="password"
            show-password
            placeholder="不少于 8 位，首次登录后需修改"
          />
          <p class="field-hint">
            登录页要求密码不少于 8 位，请在这里直接设置；账号名过短时不再把账号名当初始密码。
          </p>
        </el-form-item>
        <el-form-item label="角色权限" required>
          <el-checkbox-group v-model="form.roles">
            <el-checkbox
              v-for="role in createRoleOptions"
              :key="role.value"
              :value="role.value"
              :disabled="roleBlocked(role.value as RoleCode)"
            >
              {{ role.label }}
              <span v-if="roleBlocked(role.value as RoleCode)" class="role-blocked">
                （需下级组织）
              </span>
            </el-checkbox>
          </el-checkbox-group>
          <p class="field-hint">
            仅显示当前账号角色策略内可授予的角色；新建账号默认归属当前机构。
            学校端可为下属球队建号：选择球队角色后，在“所属机构”中选择本校球队组织。
          </p>
        </el-form-item>
        <el-form-item label="所属机构" required>
          <el-select
            v-if="auth.isAdmin || teamOrgOptions.length"
            v-model="form.orgId"
            filterable
            clearable
            style="width: 100%"
            placeholder="请选择账号归属机构"
          >
            <el-option
              v-for="org in orgs"
              :key="org.id"
              :label="org.orgType === 'TEAM' ? teamOrgLabel(org) : org.name"
              :value="org.id"
            />
          </el-select>
          <el-input v-else :model-value="formOrgLabel" disabled />
        </el-form-item>
        <el-form-item label="绑定球队">
          <el-select v-model="form.teamIds" multiple filterable clearable style="width: 100%" placeholder="可选，球队账号建议绑定">
            <el-option v-for="team in teams" :key="team.id" :label="team.name" :value="team.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="关联人员档案" :required="playerRoleSelection.length > 0">
          <el-select
            v-model="form.personId"
            filterable
            remote
            clearable
            :remote-method="searchPersons"
            :loading="personLoading"
            style="width: 100%"
            :placeholder="
              playerRoleSelection.length
                ? '运动员 / 教练账号必填：选择已有人员档案'
                : '可选；绑定后个人中心可读取档案'
            "
          >
            <el-option
              v-for="person in personOptions"
              :key="person.id"
              :label="personLabel(person)"
              :value="person.id"
            />
          </el-select>
        </el-form-item>
        <div v-if="selectedFormPerson" class="person-summary">
          <div class="person-summary__head">
            <strong>{{ selectedFormPerson.realName }}</strong>
            <span>{{ selectedFormPerson.kinds.includes('ATHLETE') ? '运动员' : '教练员' }}</span>
          </div>
          <p>{{ selectedFormPersonMeta }}</p>
        </div>
        <template v-if="needIdentityProof">
          <el-form-item label="身份证后四位">
            <el-input
              v-model="form.verifyIdCardLast4"
              maxlength="4"
              placeholder="与档案身份证后四位一致；或改填手机号"
            />
          </el-form-item>
          <el-form-item label="手机号">
            <el-input
              v-model="form.verifyPhone"
              maxlength="11"
              placeholder="档案登记手机号（11 位），与后四位二选一"
            />
          </el-form-item>
          <p class="field-hint">绑定/换绑人员时至少填写一项，用于确认不是绑错人。</p>
        </template>
        <p v-else-if="playerRoleSelection.length" class="field-hint person-required">
          账号本身不保存姓名、性别、学历等身份信息，个人资料页只读取这里绑定的人员档案。
          <router-link v-if="canOpenPeople" to="/console/admin/people">先到人员管理建档</router-link>
        </p>
        <el-alert
          v-if="personKindMismatch"
          class="person-mismatch"
          type="warning"
          :closable="false"
          show-icon
          title="人员档案身份与账号角色不匹配"
          description="运动员角色需绑定运动员档案，教练员角色需绑定教练员档案，否则个人资料与证明材料无法对应。"
        />
        <el-form-item label="账号状态">
          <el-switch v-model="form.enabled" active-text="启用" inactive-text="停用" />
        </el-form-item>
        <el-alert
          v-if="auth.isAdmin"
          type="warning"
          :closable="false"
          show-icon
          title="管理员账号权限较大"
          description="请遵循最小授权原则，仅为确需系统配置的人员分配管理员角色。"
        />
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">保存账号</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="inviteVisible" title="注册邀请" width="520px">
      <div v-loading="inviteLoading" class="invite-body">
        <el-form v-if="!inviteInfo" label-position="top">
          <el-form-item label="受邀身份" required>
            <el-radio-group v-model="inviteForm.kind">
              <el-radio-button value="ATHLETE">运动员</el-radio-button>
              <el-radio-button value="COACH">教练员</el-radio-button>
            </el-radio-group>
          </el-form-item>
          <el-form-item label="邀请组织" required>
            <el-select
              v-if="auth.isAdmin"
              v-model="inviteForm.orgId"
              filterable
              style="width: 100%"
              placeholder="请选择受邀人员所属学校或球队"
            >
              <el-option
                v-for="org in inviteOrgOptions"
                :key="org.id"
                :label="`${org.name}（${ORG_TYPE_LABELS[org.orgType]}）`"
                :value="org.id"
              />
            </el-select>
            <el-input v-else :model-value="inviteOrgLabel" disabled />
          </el-form-item>
          <el-form-item label="关联人员档案" required>
            <el-select
              v-model="inviteForm.personId"
              filterable
              remote
              clearable
              :remote-method="searchPersons"
              :loading="personLoading"
              style="width: 100%"
              placeholder="必填：选择已建档人员"
              @change="onInvitePersonChange"
            >
              <el-option
                v-for="person in personOptions"
                :key="person.id"
                :label="personLabel(person)"
                :value="person.id"
              />
            </el-select>
          </el-form-item>
          <el-alert
            v-if="!inviteForm.personId"
            class="invite-block"
            type="info"
            :closable="false"
            show-icon
            title="邀请必须绑定人员档案"
            description="注册成功后账号会关联该档案并读取本人资料；未建档人员请先在「人员管理」建档（管理员或所属学校均可录入）。"
          />
          <el-alert
            v-else-if="invitePersonKindMismatch"
            class="invite-block"
            type="warning"
            :closable="false"
            show-icon
            title="人员身份与受邀身份不一致"
            description="运动员邀请只能绑定运动员档案，教练员邀请只能绑定教练员档案。"
          />
          <p class="field-hint invite-rule">
            邀请只能挂学校或球队组织，不能挂省/市州节点。选择人员档案后，邀请组织必须与人员所属学校一致。
          </p>
          <p class="muted invite-tip">令牌 24 小时内有效且仅可使用一次，请通过安全渠道发送给受邀人。</p>
        </el-form>
        <template v-else>
          <p class="muted">请把注册链接发送给受邀人，链接 24 小时内有效且仅可使用一次。</p>
          <div class="token-box">{{ inviteLink }}</div>
          <div class="invite-meta">
            <span>有效期至</span>
            <strong>{{ dayjs(inviteInfo.expiresAt).format('YYYY-MM-DD HH:mm') }}</strong>
          </div>
        </template>
      </div>
      <template #footer>
        <el-button @click="inviteVisible = false">关闭</el-button>
        <el-button
          v-if="!inviteInfo"
          type="primary"
          :loading="inviteLoading"
          :disabled="!inviteForm.personId || invitePersonKindMismatch"
          @click="generateInvite"
        >
          生成令牌
        </el-button>
        <template v-else>
          <el-button @click="copyToken">复制令牌</el-button>
          <el-button type="primary" @click="copyLink">复制注册链接</el-button>
        </template>
      </template>
    </el-dialog>

    <el-dialog
      v-model="batchVisible"
      title="批量邀请"
      width="760px"
      :close-on-click-modal="false"
    >
      <div class="batch-head">
        <div>
          <strong>用 Excel 名单批量签发注册邀请</strong>
          <p class="muted">
            仅给人员主档中已建档的人员发放（按身份证号匹配）；未建档、姓名不符、已绑定账号或已有未使用邀请的行会失败。
          </p>
          <p class="people-hint">
            <template v-if="canOpenPeople">
              名单必须先有人员主档，请
              <router-link to="/console/admin/people">先去人员管理建档</router-link>
              。
            </template>
            <template v-else>
              名单必须先有人员主档；当前账号无人员管理权限，请联系管理员或学校端在「人员管理」录入。
            </template>
          </p>
        </div>
        <a class="template-link" :href="templateUrl" download="批量邀请模板.xlsx">
          <el-icon><Download /></el-icon>
          下载 Excel 模板
        </a>
      </div>

      <el-form label-position="top">
        <div class="form-grid">
          <el-form-item label="默认邀请组织（可选）">
            <el-select
              v-if="auth.isAdmin"
              v-model="batchOrgId"
              filterable
              clearable
              style="width: 100%"
              placeholder="表格组织编码为空时使用"
            >
              <el-option
                v-for="org in inviteOrgOptions"
                :key="org.id"
                :label="`${org.name}（${ORG_TYPE_LABELS[org.orgType]}）`"
                :value="org.id"
              />
            </el-select>
            <el-input v-else :model-value="batchFallbackOrgLabel" disabled />
            <p class="field-hint">
              名单每行必须填写学校/球队组织编码，不能使用省/市州节点；组织编码留空时才使用默认值。
            </p>
          </el-form-item>
          <el-form-item label="邀请有效期">
            <el-select v-model="batchExpiresMinutes" style="width: 100%">
              <el-option :value="1440" label="24 小时（默认）" />
              <el-option :value="4320" label="3 天" />
              <el-option :value="10080" label="7 天" />
            </el-select>
          </el-form-item>
        </div>
        <el-form-item label="名单文件" required>
          <div class="file-picker">
            <input
              ref="batchFileInput"
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              class="file-input"
              @change="onBatchFileChange"
            />
            <el-button :icon="UploadFilled" @click="pickBatchFile">选择 .xlsx 文件</el-button>
            <span v-if="batchFile" class="file-name">{{ batchFile.name }}</span>
            <span v-else class="muted">未选择文件，单批最多 500 行、5MB</span>
            <el-button v-if="batchFile" link type="danger" @click="clearBatchFile">移除</el-button>
          </div>
        </el-form-item>
      </el-form>

      <el-alert
        type="info"
        :closable="false"
        show-icon
        title="邀请凭证只出现一次"
        description="签发成功后会自动下载 CSV，内含每人的注册链接/令牌与失败原因；请立即分发并妥善保管，关闭后无法再次查看同一批凭证。"
      />

      <div v-if="batchSummary" class="batch-result">
        <div class="batch-summary">
          <span class="batch-summary__ok">成功 {{ batchSummary.success }} 条</span>
          <span class="batch-summary__fail">失败 {{ batchSummary.failure }} 条</span>
          <span class="muted">共 {{ batchSummary.total }} 条</span>
        </div>
        <el-table
          v-if="batchFailureRows.length"
          :data="batchFailureRows"
          size="small"
          max-height="240"
          style="width: 100%"
        >
          <el-table-column prop="rowNo" label="行号" width="62" />
          <el-table-column prop="realName" label="姓名" width="100" />
          <el-table-column prop="maskedIdNumber" label="证件号" width="145" />
          <el-table-column label="角色" width="82">
            <template #default="{ row }">{{ roleLabel(row.kind) }}</template>
          </el-table-column>
          <el-table-column prop="orgCode" label="组织编码" width="110" />
          <el-table-column label="错误码" width="145">
            <template #default="{ row }">
              <el-tag v-if="row.code" type="danger" size="small" effect="plain">
                {{ row.code }}
              </el-tag>
              <span v-else class="muted">—</span>
            </template>
          </el-table-column>
          <el-table-column prop="error" label="失败原因" min-width="180" show-overflow-tooltip />
          <el-table-column label="字段错误" min-width="210">
            <template #default="{ row }">
              <span v-if="row.fieldErrors?.length" class="field-errors">
                <span
                  v-for="(item, index) in row.fieldErrors"
                  :key="index"
                  class="field-errors__item"
                >
                  {{ [item.field, item.reason].filter(Boolean).join('：') }}
                </span>
              </span>
              <span v-else class="muted">—</span>
            </template>
          </el-table-column>
        </el-table>
        <p class="muted batch-footnote">
          成功行的邀请凭证只在本次下载的 CSV 中；如文件丢失，需等待原邀请过期后重新签发。
        </p>
      </div>

      <template #footer>
        <el-button @click="batchVisible = false">关闭</el-button>
        <el-button v-if="batchCsvBlob" :icon="Download" @click="downloadBatchCsv">
          再次下载 CSV
        </el-button>
        <el-button
          v-else
          type="primary"
          :loading="batchLoading"
          :disabled="!batchFile"
          @click="submitBatch"
        >
          上传并签发
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.scope-alert {
  margin-bottom: 16px;
}

.account-cell {
  display: flex;
  align-items: center;
  gap: 10px;
}

.account-cell__avatar {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--brand-50);
  color: var(--brand-700);
  font-size: 12px;
  font-weight: 700;
}

.account-cell strong {
  display: block;
  font-size: 12.5px;
}

.account-cell small {
  display: block;
  margin-top: 2px;
  font-size: 9.5px;
  color: var(--ink-300);
}

.role-tag {
  margin: 2px 4px 2px 0;
}

.role-blocked {
  margin-left: 2px;
  font-size: 10px;
  color: var(--ink-300);
}

.form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0 16px;
}

.invite-body {
  min-height: 130px;
}

.invite-tip {
  margin: 2px 0 0;
  font-size: 11px;
  line-height: 1.7;
}

.field-hint {
  margin: 6px 0 0;
  font-size: 11px;
  line-height: 1.6;
  color: var(--ink-300);
}

.person-summary {
  margin: -4px 0 14px;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--brand-50);
}

.person-summary__head {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.person-summary__head strong {
  font-size: 13px;
  color: var(--ink-700);
}

.person-summary__head span {
  font-size: 10px;
  color: var(--brand-700);
}

.person-summary p {
  margin: 4px 0 0;
  font-size: 11px;
  line-height: 1.6;
  color: var(--ink-500);
}

.person-required {
  margin: -4px 0 14px;
}

.person-required a {
  margin-left: 4px;
  color: var(--brand-700);
  font-weight: 600;
}

.person-mismatch {
  margin-bottom: 14px;
}

.invite-block {
  margin: -4px 0 12px;
}

.invite-rule {
  margin: 0 0 8px;
}

.people-hint {
  margin: 6px 0 0;
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--brand-700);
}

.people-hint a {
  color: var(--brand-700);
  font-weight: 600;
  text-decoration: underline;
}

.field-errors {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.field-errors__item {
  padding: 2px 6px;
  border-radius: 4px;
  background: var(--live-soft, #fdf0ed);
  color: var(--danger-600, #b33a3a);
  font-size: 10.5px;
  line-height: 1.45;
}

.batch-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 18px;
  margin-bottom: 18px;
}

.batch-head strong {
  font-size: 13px;
}

.batch-head p {
  margin: 6px 0 0;
  max-width: 480px;
  font-size: 11.5px;
  line-height: 1.7;
}

.template-link {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
  padding: 7px 12px;
  border: 1px solid var(--brand-300);
  border-radius: 8px;
  background: var(--brand-50);
  color: var(--brand-700);
  font-size: 12px;
  text-decoration: none;
}

.template-link:hover {
  background: var(--brand-100);
}

.file-picker {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.file-input {
  display: none;
}

.file-name {
  font-size: 12px;
  color: var(--brand-700);
  word-break: break-all;
}

.batch-result {
  margin-top: 16px;
}

.batch-summary {
  display: flex;
  align-items: baseline;
  gap: 14px;
  margin-bottom: 10px;
  font-size: 12px;
}

.batch-summary__ok {
  color: var(--brand-700);
  font-weight: 700;
}

.batch-summary__fail {
  color: var(--danger-600, #b33a3a);
  font-weight: 700;
}

.batch-footnote {
  margin: 10px 0 0;
  font-size: 11px;
  line-height: 1.7;
}

.token-box {
  margin-top: 10px;
  padding: 14px 16px;
  border: 1px dashed var(--brand-300);
  border-radius: 10px;
  background: var(--brand-50);
  font-family: 'JetBrains Mono', Consolas, monospace;
  font-size: 13px;
  letter-spacing: 0.04em;
  color: var(--brand-800);
  word-break: break-all;
}

.invite-meta {
  display: flex;
  justify-content: space-between;
  margin-top: 10px;
  font-size: 11px;
  color: var(--ink-500);
}

@media (max-width: 640px) {
  .form-grid {
    grid-template-columns: 1fr;
  }
}
</style>
