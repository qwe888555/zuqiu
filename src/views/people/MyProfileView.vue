<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox, type UploadRequestOptions } from 'element-plus'
import { Camera, Collection, EditPen, Lock, OfficeBuilding, Refresh } from '@element-plus/icons-vue'
import { correctionApi, fileApi, meApi, personApi, schoolApi, transferApi } from '../../api'
import type {
  CorrectionApplyPayload,
  CorrectionField,
  CorrectionRequest,
  CorrectionStatus,
  Person,
  PersonChangeLog,
  TransferRequest,
  TransferRequestType,
} from '../../api/types'
import { COACH_CATEGORY_LABELS, educationLabel, educationOptionsFor } from '../../config/labels'
import { isBirthDateMatchIdCard, isValidIdCard } from '../../utils/idCard'
import { useAuthStore } from '../../stores/auth'
import { httpStatusOf } from '../../utils/httpError'
import PageHeader from '../../components/common/PageHeader.vue'

const router = useRouter()
const auth = useAuthStore()
const loading = ref(false)
const saving = ref(false)
const editing = ref(false)
const person = ref<Person | null>(null)
/** unbound=账号未绑定人员档案（404）；error=其他读取失败。两种状态都不允许编辑。 */
const profileState = ref<'loading' | 'ready' | 'unbound' | 'error'>('loading')

const form = reactive({
  realName: '',
  gender: '',
  birthDate: '',
  education: '',
  coachCategory: '',
})

/** 本人可提交字段：手机号/验证码与头像走后端待开通字段，类型上先放宽。 */
type ProfilePayload = Partial<Person> & {
  version: number
  phone?: string
  phoneCode?: string
}

/** 教练员类别字典与后端 seed 一致，仅教练身份展示与提交。 */
const coachCategoryOptions = Object.entries(COACH_CATEGORY_LABELS).map(([value, label]) => ({
  value,
  label,
}))

function coachCategoryLabel(code?: Person['coachCategory']) {
  if (!code) return ''
  return COACH_CATEGORY_LABELS[code as keyof typeof COACH_CATEGORY_LABELS] || code
}

/** 后端未提供接口/字段时按「待开通」处理，页面对应入口置灰提示。 */
function isApiUnavailable(error: unknown, statuses: number[] = [400, 404, 422]) {
  const status = httpStatusOf(error)
  return status !== undefined && statuses.includes(status)
}

const GENDER_LABELS: Record<string, string> = {
  MALE: '男',
  FEMALE: '女',
  UNSPECIFIED: '未说明',
}

const genderLabel = computed(() => (form.gender ? GENDER_LABELS[form.gender] || form.gender : '未填写'))
const educationDisplay = computed(() => educationLabel(form.education))
/** 学历选项按人员身份收窄：运动员只有学段，教练只有大学。 */
const educationOptions = computed(() => educationOptionsFor(person.value?.kinds || []))

const kindLabel = computed(() => {
  const kinds = person.value?.kinds || []
  return kinds.map((kind) => (kind === 'ATHLETE' ? '运动员' : '教练员')).join(' / ') || '—'
})
const canEdit = computed(() => !!person.value && profileState.value === 'ready')

function fillForm(source: Person) {
  Object.assign(form, {
    realName: source.realName || '',
    gender: source.gender || '',
    birthDate: source.birthDate || '',
    education: source.education || '',
    coachCategory: source.coachCategory || '',
  })
}

async function load() {
  loading.value = true
  profileState.value = 'loading'
  try {
    // 404 表示账号未绑定人员档案，属正常业务状态，不弹全局错误。
    const result = await meApi.profile({ silentError: true })
    person.value = result
    profileState.value = 'ready'
    fillForm(result)
    void refreshAvatar()
    void loadChanges()
  } catch (error) {
    person.value = null
    profileState.value = httpStatusOf(error) === 404 ? 'unbound' : 'error'
    Object.assign(form, { realName: '', gender: '', birthDate: '', education: '' })
    editing.value = false
  } finally {
    loading.value = false
  }
}

async function save() {
  if (!person.value) return ElMessage.warning('账号尚未绑定人员档案，无法修改个人资料')
  if (!form.realName.trim()) return ElMessage.warning('请填写真实姓名')
  const current = person.value
  const keyChanged =
    form.realName.trim() !== (current.realName || '') ||
    (form.gender || '') !== (current.gender || '') ||
    form.birthDate !== (current.birthDate || '')
  saving.value = true
  try {
    // 后端 MyProfileUpdate 接受姓名/性别/出生日期/学历/教练类别；学校归属、证件与手机号走各自入口。
    const payload: ProfilePayload = {
      version: current.version,
      realName: form.realName.trim(),
      gender: (form.gender || undefined) as Person['gender'],
      birthDate: form.birthDate || undefined,
      // education 未传＝保留原值，传空串才会清空。
      education: form.education.trim(),
    }
    if (isCoachPerson.value) payload.coachCategory = form.coachCategory || undefined
    person.value = await meApi.updateProfile(payload)
    fillForm(person.value)
    profileState.value = 'ready'
    ElMessage.success(
      keyChanged ? '档案已更新，姓名/性别/出生日期变更后需重新审核' : '档案已更新',
    )
    await auth.fetchMe()
    editing.value = false
  } catch (error) {
    // 版本冲突说明档案已在其他端更新，拉取最新数据后由本人确认再保存。
    if (httpStatusOf(error) === 409) {
      ElMessage.warning('档案已被其他端更新，已重新加载最新数据')
      await load()
    }
  } finally {
    saving.value = false
  }
}

function startEdit() {
  if (!canEdit.value) {
    ElMessage.warning(
      profileState.value === 'unbound'
        ? '当前账号未绑定人员档案，请先联系管理员绑定'
        : '个人资料尚未加载成功，请刷新后重试',
    )
    return
  }
  editing.value = true
}

function cancelEdit() {
  if (!person.value) {
    editing.value = false
    return
  }
  fillForm(person.value)
  editing.value = false
}

// ------------------------------------------------------------------ 转学 / 升学
/** 跨校升学或转学：本人发起，目标学校确认后由服务端迁移档案与账号，无需重建。 */
const transferVisible = ref(false)
const transferSaving = ref(false)
const transferLoading = ref(false)
/** 目标学校候选：仅启用且后端返回 orgId 的学校，并排除本校。 */
const targetSchools = ref<Array<{ value: string; label: string }>>([])
const myTransfers = ref<TransferRequest[]>([])
/** 404 表示转校接口尚未上线，页面只提示、不报错。 */
const transferUnavailable = ref(false)
const transferForm = reactive<{
  requestType: TransferRequestType
  targetSchoolOrgId: string
  reason: string
}>({ requestType: 'TRANSFER_IN', targetSchoolOrgId: '', reason: '' })
const pendingTransfer = computed(() => myTransfers.value.find((item) => item.status === 'PENDING'))
/** 教练员同样会调动学校：文案按人员身份切换，避免给教练显示「升学」字样。 */
const isCoachPerson = computed(() => (person.value?.kinds || []).includes('COACH'))
const isOutTransfer = computed(() => transferForm.requestType === 'TRANSFER_OUT')
const targetSchoolRequired = computed(() => transferForm.requestType === 'TRANSFER_IN')
const transferMaterialHint = computed(() =>
  isCoachPerson.value ? '教练证书 / 聘用证明' : '学籍 / 录取通知',
)
const transferTitle = computed(() =>
  isOutTransfer.value ? '离校待接收' : isCoachPerson.value ? '调动 / 变更学校' : '转学 / 升学',
)
const transferDesc = computed(() => {
  if (isOutTransfer.value) {
    return '暂未确定新学校时可申请离校待接收；原学校确认后，档案归属置空、账号保留但不再挂组织与球队，后续确定新学校后再由新学校接收。'
  }
  return isCoachPerson.value
    ? '跨校调动时由本人发起申请；目标学校确认后，人员档案、证明材料与登录账号一并迁入新学校，原学校球队任职关系退出，档案重新审核。'
    : '小学毕业升入初中、跨校转学时由本人发起申请；目标学校确认后，人员档案、证明材料与登录账号一并迁入新学校，原球队关系退出，档案重新审核。'
})
const transferActionLabel = computed(() =>
  isOutTransfer.value ? '申请离校待接收' : isCoachPerson.value ? '申请变更学校' : '申请转学 / 升学',
)
const transferReasonLabel = computed(() =>
  isOutTransfer.value ? '离校原因' : isCoachPerson.value ? '调动原因' : '转学 / 升学原因',
)
const transferReasonPlaceholder = computed(() =>
  isCoachPerson.value
    ? '如：2027 年调入该校担任足球教练'
    : '如：2026 年小学毕业升入该校初中部',
)
const TRANSFER_STATUS_LABELS: Record<TransferRequest['status'], string> = {
  PENDING: '待确认',
  APPROVED: '已迁入',
  REJECTED: '已驳回',
  CANCELED: '已撤回',
}

function transferTagType(status: TransferRequest['status']) {
  if (status === 'APPROVED') return 'success'
  if (status === 'REJECTED') return 'danger'
  if (status === 'PENDING') return 'warning'
  return 'info'
}

async function loadMyTransfers() {
  transferLoading.value = true
  try {
    const result = await transferApi.list(
      { scope: 'mine', page: 1, pageSize: 10 },
      { silentError: true },
    )
    myTransfers.value = result.items
    transferUnavailable.value = false
  } catch (error) {
    myTransfers.value = []
    transferUnavailable.value = httpStatusOf(error) === 404
  } finally {
    transferLoading.value = false
  }
}

async function loadTargetSchools() {
  try {
    // 学校列表对所有角色开放；缺少 orgId 的学校无法作为迁移目标，直接排除。
    const result = await schoolApi.list({ isActive: true, page: 1, pageSize: 200 })
    targetSchools.value = result.items
      .filter((school) => school.orgId && school.orgId !== auth.user?.orgId)
      .map((school) => ({ value: school.orgId as string, label: school.name }))
  } catch {
    targetSchools.value = []
  }
}

async function openTransfer() {
  if (!person.value) return ElMessage.warning('账号尚未绑定人员档案，无法申请变更学校')
  if (pendingTransfer.value) {
    return ElMessage.warning('已有待确认的变更申请，请等待目标学校处理或先撤回')
  }
  Object.assign(transferForm, { requestType: 'TRANSFER_IN', targetSchoolOrgId: '', reason: '' })
  transferVisible.value = true
  await loadTargetSchools()
}

async function submitTransfer() {
  if (targetSchoolRequired.value && !transferForm.targetSchoolOrgId) {
    return ElMessage.warning('请选择目标学校')
  }
  if (transferForm.reason.trim().length < 5) {
    return ElMessage.warning('请填写申请原因（至少 5 个字）')
  }
  transferSaving.value = true
  try {
    await transferApi.apply({
      requestType: transferForm.requestType,
      targetSchoolOrgId: transferForm.targetSchoolOrgId || undefined,
      reason: transferForm.reason.trim(),
    })
    ElMessage.success(
      isOutTransfer.value ? '离校申请已提交，等待原学校确认' : '转学申请已提交，等待目标学校确认',
    )
    transferVisible.value = false
    await loadMyTransfers()
  } catch (error) {
    if (httpStatusOf(error) === 404) {
      ElMessage.warning('转校申请功能待服务端开通')
    }
  } finally {
    transferSaving.value = false
  }
}

async function cancelTransfer(item: TransferRequest) {
  try {
    await ElMessageBox.confirm('撤回后如需转学需重新提交申请，确定撤回？', '撤回转学申请', {
      type: 'warning',
      confirmButtonText: '撤回',
      cancelButtonText: '取消',
    })
  } catch {
    return
  }
  try {
    await transferApi.cancel(item.id)
    ElMessage.success('申请已撤回')
    await loadMyTransfers()
  } catch {
    // 拦截器提示
  }
}

// ---------------------------------------------------------------- 本人自助维护
const avatarSrc = ref('')
const avatarUploading = ref(false)

/** 头像可能只返回 fileId，展示前换取短期签名地址；换取失败保持占位。 */
async function refreshAvatar() {
  const current = person.value
  if (!current) {
    avatarSrc.value = ''
    return
  }
  if (current.avatarUrl) {
    avatarSrc.value = current.avatarUrl
    return
  }
  avatarSrc.value = ''
  if (!current.avatarFileId) return
  try {
    avatarSrc.value = (await fileApi.signedUrl(current.avatarFileId, 'thumbnail')).url
  } catch {
    // 非图片或签名失败时保持默认占位
  }
}

async function uploadAvatar(options: UploadRequestOptions) {
  const current = person.value
  if (!current) return
  const file = options.file
  if (!file.type.startsWith('image/')) return ElMessage.warning('请选择图片文件')
  if (file.size > 5 * 1024 * 1024) return ElMessage.warning('头像不能超过 5MB')
  avatarUploading.value = true
  let uploadedId = ''
  try {
    const record = await fileApi.upload(file, 'PERSON', current.id, 'AVATAR')
    uploadedId = record.id
    const payload: ProfilePayload = {
      version: current.version,
      realName: current.realName,
      gender: current.gender,
      birthDate: current.birthDate || undefined,
      education: current.education || '',
      avatarFileId: record.id,
    }
    if (isCoachPerson.value) payload.coachCategory = current.coachCategory || undefined
    person.value = await meApi.updateProfile(payload, { silentError: true })
    fillForm(person.value)
    await refreshAvatar()
    ElMessage.success('头像已更新')
  } catch (error) {
    // 后端尚未放开 avatarFileId 时清理已上传文件，避免留下孤立附件。
    if (uploadedId) void fileApi.remove(uploadedId).catch(() => undefined)
    if (isApiUnavailable(error)) {
      ElMessage.warning('头像自助修改待服务端开通')
    } else if (!uploadedId) {
      // 上传阶段已由拦截器提示，这里不重复弹窗
    } else {
      ElMessage.warning('头像更新失败，请稍后重试')
    }
  } finally {
    avatarUploading.value = false
  }
}

// ---------------------------------------------------------------- 手机号（验证码）
const phoneVisible = ref(false)
const phoneSaving = ref(false)
const phoneSending = ref(false)
const phoneCodeSent = ref(false)
const phoneForm = reactive({ phone: '', code: '' })

function openPhone() {
  phoneForm.phone = ''
  phoneForm.code = ''
  phoneCodeSent.value = false
  phoneVisible.value = true
}

async function sendPhoneCode() {
  const phone = phoneForm.phone.trim()
  if (!/^1[3-9]\d{9}$/.test(phone)) return ElMessage.warning('请填写正确的 11 位手机号')
  phoneSending.value = true
  try {
    await meApi.sendPhoneCode(phone)
    phoneCodeSent.value = true
    ElMessage.success('验证码已发送，请注意查收')
  } catch (error) {
    if (isApiUnavailable(error)) {
      ElMessage.warning('短信验证码服务待服务端开通')
    } else {
      ElMessage.warning('验证码发送失败，请稍后重试')
    }
  } finally {
    phoneSending.value = false
  }
}

async function submitPhone() {
  const current = person.value
  if (!current) return
  const phone = phoneForm.phone.trim()
  if (!/^1[3-9]\d{9}$/.test(phone)) return ElMessage.warning('请填写正确的 11 位手机号')
  if (!/^\d{4,8}$/.test(phoneForm.code.trim())) return ElMessage.warning('请填写收到的短信验证码')
  phoneSaving.value = true
  try {
    const payload: ProfilePayload = {
      version: current.version,
      realName: current.realName,
      gender: current.gender,
      birthDate: current.birthDate || undefined,
      education: current.education || '',
      phone,
      phoneCode: phoneForm.code.trim(),
    }
    if (isCoachPerson.value) payload.coachCategory = current.coachCategory || undefined
    person.value = await meApi.updateProfile(payload, { silentError: true })
    fillForm(person.value)
    phoneVisible.value = false
    ElMessage.success('手机号已更新')
  } catch (error) {
    if (isApiUnavailable(error)) {
      ElMessage.warning('手机号自助修改待服务端开通')
    } else {
      ElMessage.warning('手机号修改失败，请稍后重试')
    }
  } finally {
    phoneSaving.value = false
  }
}

// ---------------------------------------------------------------- 身份证号更正申请
const idVisible = ref(false)
const idSaving = ref(false)
const idForm = reactive({
  field: 'ID_NUMBER' as CorrectionField,
  newIdNumber: '',
  newName: '',
  education: '',
  phone: '',
  phoneCode: '',
  reason: '',
})
const corrPhoneSending = ref(false)
const corrCodeSent = ref(false)
const myCorrections = ref<CorrectionRequest[]>([])
const correctionLoading = ref(false)
/** 接口未上线时置灰入口，避免反复点出报错。 */
const correctionUnavailable = ref(false)
const myChanges = ref<PersonChangeLog[]>([])
const changeLoading = ref(false)
const CORRECTION_STATUS_LABELS: Record<CorrectionStatus, string> = {
  PENDING: '待审核',
  APPROVED: '已通过',
  REJECTED: '已驳回',
}

const CORRECTION_FIELD_LABELS: Record<CorrectionField, string> = {
  ID_NUMBER: '身份证号',
  REAL_NAME: '姓名',
  EDUCATION: '学历',
  PHONE: '手机号',
}

const CORRECTION_FIELD_OPTIONS = (Object.keys(CORRECTION_FIELD_LABELS) as CorrectionField[]).map(
  (value) => ({ value, label: CORRECTION_FIELD_LABELS[value] }),
)

function correctionFieldLabel(field: CorrectionField) {
  return CORRECTION_FIELD_LABELS[field] || field
}

function correctionTagType(status: CorrectionStatus) {
  if (status === 'APPROVED') return 'success'
  if (status === 'REJECTED') return 'danger'
  return 'warning'
}

const CHANGE_TYPE_LABELS: Record<string, string> = {
  CREATE: '建档',
  UPDATE: '资料更新',
  AUDIT: '审核',
}

const FIELD_LABELS: Record<string, string> = {
  realName: '姓名',
  gender: '性别',
  birthDate: '出生日期',
  education: '学历',
  phoneMasked: '手机号',
  photoFileId: '头像',
  audit_status: '审核状态',
  idCardMasked: '身份证号',
}

function fieldLabel(field: string) {
  return FIELD_LABELS[field] || field
}

function formatChangeEntry(entry: PersonChangeLog['fieldChanges'][number]) {
  const oldText = entry.old === null || entry.old === undefined || entry.old === '' ? '空' : String(entry.old)
  const newText = entry.new === null || entry.new === undefined || entry.new === '' ? '空' : String(entry.new)
  return `${fieldLabel(entry.field)}：${oldText} → ${newText}`
}

async function loadChanges() {
  if (!person.value) return
  changeLoading.value = true
  try {
    myChanges.value = await personApi.changes(person.value.id, { silentError: true })
  } catch {
    myChanges.value = []
  } finally {
    changeLoading.value = false
  }
}

async function loadCorrections() {
  correctionLoading.value = true
  try {
    const { items } = await correctionApi.list(
      { scope: 'mine', page: 1, pageSize: 10 },
      { silentError: true },
    )
    myCorrections.value = items
    correctionUnavailable.value = false
  } catch (error) {
    if (isApiUnavailable(error, [404, 405])) {
      correctionUnavailable.value = true
      myCorrections.value = []
    }
  } finally {
    correctionLoading.value = false
  }
}

function onCorrFieldChange() {
  idForm.phone = ''
  idForm.phoneCode = ''
  corrCodeSent.value = false
}

function openIdCorrection() {
  idForm.field = 'ID_NUMBER'
  idForm.newIdNumber = ''
  idForm.newName = ''
  idForm.education = ''
  idForm.phone = ''
  idForm.phoneCode = ''
  idForm.reason = ''
  corrCodeSent.value = false
  idVisible.value = true
}

async function sendCorrPhoneCode() {
  const phone = idForm.phone.trim()
  if (!/^1[3-9]\d{9}$/.test(phone)) return ElMessage.warning('请填写正确的 11 位手机号')
  corrPhoneSending.value = true
  try {
    await meApi.sendPhoneCode(phone)
    corrCodeSent.value = true
    ElMessage.success('验证码已发送，请注意查收')
  } catch (error) {
    if (isApiUnavailable(error)) {
      ElMessage.warning('短信验证码服务待服务端开通')
    } else {
      ElMessage.warning('验证码发送失败，请稍后重试')
    }
  } finally {
    corrPhoneSending.value = false
  }
}

async function submitIdCorrection() {
  const reason = idForm.reason.trim()
  if (reason.length < 5) return ElMessage.warning('请填写更正原因（至少 5 个字）')

  const payload: CorrectionApplyPayload = { field: idForm.field, reason }

  if (idForm.field === 'ID_NUMBER') {
    const newIdNumber = idForm.newIdNumber.trim().toUpperCase()
    if (!isValidIdCard(newIdNumber)) return ElMessage.warning('请填写正确的 18 位身份证号')
    if (person.value?.birthDate && !isBirthDateMatchIdCard(person.value.birthDate, newIdNumber)) {
      return ElMessage.warning('新身份证号生日与档案出生日期不一致，请先更正出生日期或核对号码')
    }
    payload.newIdNumber = newIdNumber
  } else if (idForm.field === 'REAL_NAME') {
    const newName = idForm.newName.trim()
    if (newName.length < 2) return ElMessage.warning('请填写正确的姓名')
    payload.newName = newName
  } else if (idForm.field === 'EDUCATION') {
    payload.education = idForm.education.trim()
  } else if (idForm.field === 'PHONE') {
    const phone = idForm.phone.trim()
    if (!/^1[3-9]\d{9}$/.test(phone)) return ElMessage.warning('请填写正确的 11 位手机号')
    if (!/^\d{4,8}$/.test(idForm.phoneCode.trim())) return ElMessage.warning('请填写收到的短信验证码')
    payload.phone = phone
    payload.phoneCode = idForm.phoneCode.trim()
  }

  idSaving.value = true
  try {
    await correctionApi.apply(payload)
    ElMessage.success('更正申请已提交，待审核通过后生效')
    idVisible.value = false
    await loadCorrections()
  } catch (error) {
    if (isApiUnavailable(error, [404, 405])) {
      correctionUnavailable.value = true
      ElMessage.warning('信息更正申请待服务端开通')
    }
  } finally {
    idSaving.value = false
  }
}

onMounted(() => {
  void load()
  void loadMyTransfers()
  void loadCorrections()
})
</script>

<template>
  <div class="page">
    <PageHeader
      title="个人资料"
      description="本人可维护头像、手机号、姓名、性别、出生日期、学历与教练员类别；修改姓名、性别或出生日期后档案需重新审核，身份证号需提交更正申请。学生升学/转学、教练员调动请使用右侧迁移申请，档案与账号一起迁移，无需重新建号。"
    >
      <template #actions>
        <template v-if="editing">
          <el-button @click="cancelEdit">取消</el-button>
          <el-button type="primary" :loading="saving" @click="save">保存</el-button>
        </template>
        <template v-else>
          <el-button :icon="Refresh" @click="load">刷新</el-button>
          <el-button v-if="canEdit" type="primary" @click="startEdit">编辑资料</el-button>
        </template>
      </template>
    </PageHeader>

    <el-alert
      v-if="profileState === 'unbound'"
      class="state-alert"
      type="warning"
      :closable="false"
      show-icon
      title="当前账号未绑定人员档案"
      description="个人资料来自人员档案；请联系管理员在「参赛账号」中完成绑定，绑定前不开放资料修改。"
    />
    <el-alert
      v-else-if="profileState === 'error'"
      class="state-alert"
      type="error"
      :closable="false"
      show-icon
      title="个人资料读取失败"
      description="请稍后刷新重试；读取成功前暂不开放资料修改。"
    />

    <div v-loading="loading" class="profile-grid">
      <section class="page-card profile-main">
        <div class="profile-hero">
          <span class="profile-hero__avatar">
            <img v-if="avatarSrc" :src="avatarSrc" alt="" />
            <template v-else>{{ (person?.realName || '未绑定').slice(0, 1) }}</template>
          </span>
          <div class="profile-hero__info">
            <div class="profile-hero__title">
              <h2>{{ person?.realName || '未绑定人员档案' }}</h2>
            </div>
            <p>{{ kindLabel }} · {{ person?.schoolName || '学校未登记' }}</p>
            <small>登录账号 {{ auth.user?.username || '—' }} · 档案编号 {{ person?.id || '—' }}</small>
            <el-upload
              v-if="canEdit"
              class="avatar-upload"
              :show-file-list="false"
              accept="image/*"
              :http-request="uploadAvatar"
            >
              <el-button link type="primary" size="small" :icon="Camera" :loading="avatarUploading">
                更换头像
              </el-button>
            </el-upload>
          </div>
        </div>

        <div class="section-title">基础信息</div>

        <el-empty
          v-if="!person"
          :description="profileState === 'unbound' ? '账号未绑定人员档案，暂无可显示的身份信息' : '个人资料读取失败，暂无可显示的身份信息'"
          :image-size="70"
        />

        <!-- 查看模式 -->
        <div v-else-if="!editing" class="info-grid">
          <div class="info-item">
            <span class="info-item__label">真实姓名</span>
            <span class="info-item__value">{{ form.realName || '未填写' }}</span>
          </div>
          <div class="info-item">
            <span class="info-item__label">性别</span>
            <span class="info-item__value">{{ genderLabel }}</span>
          </div>
          <div class="info-item">
            <span class="info-item__label">出生日期</span>
            <span class="info-item__value">{{ form.birthDate || '未填写' }}</span>
          </div>
          <div class="info-item">
            <span class="info-item__label">学校 / 单位</span>
            <span class="info-item__value">{{ person?.schoolName || '未登记' }}</span>
          </div>
          <div class="info-item">
            <span class="info-item__label">人员类型</span>
            <span class="info-item__value">{{ kindLabel }}</span>
          </div>
          <div class="info-item">
            <span class="info-item__label">学历</span>
            <span class="info-item__value">{{ educationDisplay }}</span>
          </div>
          <div v-if="person?.coachCategory" class="info-item">
            <span class="info-item__label">教练员类别</span>
            <span class="info-item__value">{{ coachCategoryLabel(person.coachCategory) }}</span>
          </div>
        </div>

        <!-- 编辑模式 -->
        <el-form v-else-if="canEdit" :model="form" label-position="top" class="profile-form">
          <p class="form-tip form-tip--top">
            <el-icon><Lock /></el-icon>
            姓名、性别与出生日期变更后，已通过的档案会重新进入审核；学校归属走右侧迁移申请，手机号与身份证号请用下方对应入口。
          </p>
          <div class="form-grid">
            <el-form-item label="真实姓名" required>
              <el-input v-model="form.realName" placeholder="与身份证保持一致" />
            </el-form-item>
            <el-form-item label="性别">
              <el-select v-model="form.gender" clearable placeholder="未填写" style="width: 100%">
                <el-option label="男" value="MALE" />
                <el-option label="女" value="FEMALE" />
                <el-option label="未说明" value="UNSPECIFIED" />
              </el-select>
            </el-form-item>
            <el-form-item label="出生日期">
              <el-date-picker
                v-model="form.birthDate"
                type="date"
                value-format="YYYY-MM-DD"
                placeholder="选择日期"
                style="width: 100%"
              />
            </el-form-item>
            <el-form-item label="学校 / 单位">
              <div class="readonly-field">{{ person?.schoolName || '未登记' }}</div>
            </el-form-item>
            <el-form-item label="学历">
              <el-select
                v-model="form.education"
                style="width: 100%"
                clearable
                filterable
                allow-create
                default-first-option
                placeholder="选择或输入学历"
              >
                <el-option
                  v-for="option in educationOptions"
                  :key="option.value"
                  :label="option.label"
                  :value="option.value"
                />
              </el-select>
            </el-form-item>
            <el-form-item v-if="isCoachPerson" label="教练员类别">
              <el-select v-model="form.coachCategory" clearable placeholder="未填写" style="width: 100%">
                <el-option
                  v-for="option in coachCategoryOptions"
                  :key="option.value"
                  :label="option.label"
                  :value="option.value"
                />
              </el-select>
            </el-form-item>
          </div>
        </el-form>

        <div class="readonly-grid">
          <div>
            <span>登录账号</span>
            <strong>{{ auth.user?.username || '—' }}</strong>
          </div>
          <div>
            <span>账号名称</span>
            <strong>{{ auth.displayName }}</strong>
          </div>
          <template v-if="person">
            <div v-if="person.maskedIdNumber">
              <span>身份证号</span>
              <strong>{{ person.maskedIdNumber }}</strong>
              <el-button
                link
                type="primary"
                size="small"
                :disabled="!canEdit || correctionUnavailable"
                @click="openIdCorrection"
              >
                申请更正
              </el-button>
            </div>
            <div v-if="person.maskedStudentNumber">
              <span>学籍号</span>
              <strong>{{ person.maskedStudentNumber }}</strong>
            </div>
            <div>
              <span>手机号</span>
              <strong>{{ person.maskedPhone || '未填写' }}</strong>
              <el-button link type="primary" size="small" :disabled="!canEdit" @click="openPhone">
                修改
              </el-button>
            </div>
          </template>
        </div>
      </section>

      <aside class="profile-side">
        <div class="page-card side-card">
          <div class="side-card__head">
            <el-icon class="side-card__icon" :size="19"><OfficeBuilding /></el-icon>
            <h3>{{ transferTitle }}</h3>
          </div>
          <p class="side-card__text">
            {{ transferDesc }}
          </p>
          <el-button
            style="width: 100%; margin-top: 14px"
            :disabled="!canEdit"
            @click="openTransfer"
          >
            {{ transferActionLabel }}
          </el-button>
          <p v-if="pendingTransfer" class="transfer-tip">
            已有待确认申请：{{ pendingTransfer.toSchoolName || '目标学校' }}
          </p>
          <div v-if="myTransfers.length" v-loading="transferLoading" class="transfer-list">
            <div v-for="item in myTransfers" :key="item.id" class="transfer-item">
              <div class="transfer-item__head">
                <strong>{{ item.toSchoolName || '目标学校' }}</strong>
                <el-tag :type="transferTagType(item.status)" size="small" effect="plain">
                  {{ TRANSFER_STATUS_LABELS[item.status] }}
                </el-tag>
              </div>
              <small>{{ (item.createdAt || '').slice(0, 10) }} · {{ item.reason }}</small>
              <small v-if="item.reviewRemark" class="transfer-item__remark">
                审核意见：{{ item.reviewRemark }}
              </small>
              <el-button
                v-if="item.status === 'PENDING'"
                link
                type="danger"
                size="small"
                @click="cancelTransfer(item)"
              >
                撤回
              </el-button>
            </div>
          </div>
          <p v-else-if="transferUnavailable" class="transfer-tip">
            转校申请功能待服务端开通。
          </p>
        </div>

        <div class="page-card side-card">
          <div class="side-card__head">
            <el-icon class="side-card__icon" :size="19"><EditPen /></el-icon>
            <h3>信息更正</h3>
          </div>
          <p class="side-card__text">
            姓名、学历、手机号、身份证号等档案字段涉及报名资格与通知联系，本人不能直接修改；提交更正申请，审核通过后生效。
          </p>
          <el-button
            style="width: 100%; margin-top: 14px"
            :disabled="!canEdit || correctionUnavailable"
            @click="openIdCorrection"
          >
            申请更正信息
          </el-button>
          <div v-if="myCorrections.length" v-loading="correctionLoading" class="transfer-list">
            <div v-for="item in myCorrections" :key="item.id" class="transfer-item">
              <div class="transfer-item__head">
                <strong>{{ correctionFieldLabel(item.field) }}</strong>
                <el-tag :type="correctionTagType(item.status)" size="small" effect="plain">
                  {{ CORRECTION_STATUS_LABELS[item.status] }}
                </el-tag>
              </div>
              <small>
                {{ item.oldValue || '未登记' }} → {{ item.newValueMasked || '待审核' }}
              </small>
              <small>{{ (item.createdAt || '').slice(0, 10) }} · {{ item.reason }}</small>
              <small v-if="item.reviewRemark" class="transfer-item__remark">
                审核意见：{{ item.reviewRemark }}
              </small>
            </div>
          </div>
          <p v-else-if="correctionUnavailable" class="transfer-tip">
            证件更正功能待服务端开通。
          </p>
        </div>

        <div class="page-card side-card">
          <div class="side-card__head">
            <el-icon class="side-card__icon" :size="19"><Collection /></el-icon>
            <h3>变更记录</h3>
          </div>
          <p class="side-card__text">
            档案姓名、性别、出生日期、手机号、头像与审核状态的修改都会留痕，可在此查看历史变更。
          </p>
          <div v-if="myChanges.length" v-loading="changeLoading" class="transfer-list">
            <div v-for="item in myChanges" :key="item.id" class="transfer-item">
              <div class="transfer-item__head">
                <strong>{{ CHANGE_TYPE_LABELS[item.changeType] || item.changeType }}</strong>
                <small>{{ (item.createdAt || '').slice(0, 10) }}</small>
              </div>
              <small v-for="entry in item.fieldChanges" :key="entry.field" class="transfer-item__remark">
                {{ formatChangeEntry(entry) }}
              </small>
              <small v-if="item.reason" class="transfer-item__remark">原因：{{ item.reason }}</small>
            </div>
          </div>
          <p v-else-if="!changeLoading" class="transfer-tip">暂无变更记录。</p>
        </div>

        <div class="page-card side-card">
          <div class="side-card__head">
            <el-icon class="side-card__icon" :size="19"><Collection /></el-icon>
            <h3>证明材料</h3>
          </div>
          <p class="side-card__text">
            本人可上传教练资质、运动员证书、学籍证明等材料，提交后由学校端或管理员审核。
          </p>
          <el-button style="width: 100%; margin-top: 14px" @click="router.push('/console/materials')">
            维护证明材料
          </el-button>
        </div>
      </aside>
    </div>

    <el-dialog v-model="transferVisible" :title="transferActionLabel" width="540px">
      <el-alert
        type="info"
        :closable="false"
        show-icon
        title="跨校变更：档案与账号一并处理"
        :description="transferDesc"
      />
      <el-form label-position="top" style="margin-top: 16px">
        <el-form-item label="当前学校">
          <div class="readonly-field">{{ person?.schoolName || '未登记' }}</div>
        </el-form-item>
        <el-form-item v-if="isCoachPerson" label="申请类型" required>
          <el-radio-group v-model="transferForm.requestType">
            <el-radio value="TRANSFER_IN">转入 / 跨校调动</el-radio>
            <el-radio value="TRANSFER_OUT">离校待接收</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item v-if="targetSchoolRequired" label="目标学校" required>
          <el-select
            v-model="transferForm.targetSchoolOrgId"
            filterable
            placeholder="选择系统内学校"
            style="width: 100%"
          >
            <el-option
              v-for="option in targetSchools"
              :key="option.value"
              :label="option.label"
              :value="option.value"
            />
          </el-select>
          <p v-if="!targetSchools.length" class="form-tip">
            暂无可选目标学校：学校列表需返回组织 ID（orgId）后才能提交迁移。
          </p>
        </el-form-item>
        <el-form-item :label="transferReasonLabel" required>
          <el-input
            v-model="transferForm.reason"
            type="textarea"
            :rows="4"
            maxlength="200"
            show-word-limit
            :placeholder="transferReasonPlaceholder"
          />
        </el-form-item>
      </el-form>
      <el-alert
        type="warning"
        :closable="false"
        show-icon
        title="证明文件"
        :description="`如需要，请先在「证明材料」上传${transferMaterialHint}，便于学校核实。`"
      />
      <template #footer>
        <el-button @click="transferVisible = false">取消</el-button>
        <el-button
          type="primary"
          :loading="transferSaving"
          :disabled="targetSchoolRequired && !targetSchools.length"
          @click="submitTransfer"
        >
          提交申请
        </el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="phoneVisible" title="修改手机号" width="460px">
      <el-alert
        type="info"
        :closable="false"
        show-icon
        title="需短信验证"
        description="手机号用于登录与审核通知，修改前需通过短信验证码确认，验证后立即生效。"
      />
      <el-form label-position="top" style="margin-top: 16px">
        <el-form-item label="新手机号" required>
          <el-input v-model="phoneForm.phone" maxlength="11" placeholder="请输入 11 位手机号" />
        </el-form-item>
        <el-form-item label="短信验证码" required>
          <div class="code-row">
            <el-input v-model="phoneForm.code" maxlength="8" placeholder="请输入验证码" />
            <el-button :loading="phoneSending" @click="sendPhoneCode">
              {{ phoneCodeSent ? '重新发送' : '发送验证码' }}
            </el-button>
          </div>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="phoneVisible = false">取消</el-button>
        <el-button type="primary" :loading="phoneSaving" @click="submitPhone">确认修改</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="idVisible" title="申请更正个人信息" width="520px">
      <el-alert
        type="warning"
        :closable="false"
        show-icon
        title="审核通过后生效"
        description="姓名、学历、手机号、身份证号等档案字段涉及报名资格与通知联系，不能直接修改。提交后由审核端确认，通过后档案将重新进入待审核。"
      />
      <el-form label-position="top" style="margin-top: 16px">
        <el-form-item label="更正字段" required>
          <el-select v-model="idForm.field" style="width: 100%" @change="onCorrFieldChange">
            <el-option v-for="item in CORRECTION_FIELD_OPTIONS" :key="item.value" :label="item.label" :value="item.value" />
          </el-select>
        </el-form-item>

        <template v-if="idForm.field === 'ID_NUMBER'">
          <el-form-item label="当前身份证号">
            <div class="readonly-field">{{ person?.maskedIdNumber || '未登记' }}</div>
          </el-form-item>
          <el-form-item label="新身份证号" required>
            <el-input v-model="idForm.newIdNumber" maxlength="18" placeholder="请输入正确的 18 位身份证号" />
          </el-form-item>
        </template>

        <template v-else-if="idForm.field === 'REAL_NAME'">
          <el-form-item label="当前姓名">
            <div class="readonly-field">{{ person?.realName || '未登记' }}</div>
          </el-form-item>
          <el-form-item label="新姓名" required>
            <el-input v-model="idForm.newName" maxlength="20" placeholder="请输入证件上的真实姓名" />
          </el-form-item>
        </template>

        <template v-else-if="idForm.field === 'EDUCATION'">
          <el-form-item label="当前学历">
            <div class="readonly-field">{{ person?.education || '未填写' }}</div>
          </el-form-item>
          <el-form-item label="新学历">
            <el-input v-model="idForm.education" maxlength="100" placeholder="留空表示清空当前学历" />
          </el-form-item>
        </template>

        <template v-else-if="idForm.field === 'PHONE'">
          <el-form-item label="当前手机号">
            <div class="readonly-field">{{ person?.maskedPhone || '未登记' }}</div>
          </el-form-item>
          <el-form-item label="新手机号" required>
            <el-input v-model="idForm.phone" maxlength="11" placeholder="请输入 11 位手机号" />
          </el-form-item>
          <el-form-item label="短信验证码" required>
            <div class="code-row">
              <el-input v-model="idForm.phoneCode" maxlength="8" placeholder="请输入验证码" />
              <el-button :loading="corrPhoneSending" @click="sendCorrPhoneCode">
                {{ corrCodeSent ? '重新发送' : '发送验证码' }}
              </el-button>
            </div>
          </el-form-item>
        </template>

        <el-form-item label="更正原因" required>
          <el-input
            v-model="idForm.reason"
            type="textarea"
            :rows="3"
            maxlength="200"
            show-word-limit
            placeholder="说明更正原因，如登记错误、证件变更、联系方式变更等"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="idVisible = false">取消</el-button>
        <el-button type="primary" :loading="idSaving" @click="submitIdCorrection">提交申请</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.state-alert {
  margin-bottom: 16px;
}

.avatar-upload {
  margin-top: 4px;
}

.code-row {
  display: flex;
  gap: 8px;
  width: 100%;
}

.code-row :deep(.el-button) {
  flex: none;
}

.transfer-tip {
  margin-top: 10px;
  font-size: 11.5px;
  color: var(--ink-500);
}

.transfer-list {
  margin-top: 12px;
  display: grid;
  gap: 10px;
}

.transfer-item {
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--surface-2, #fafbfc);
}

.transfer-item__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.transfer-item__head strong {
  font-size: 12.5px;
  color: var(--ink-700);
}

.transfer-item small {
  display: block;
  margin-top: 4px;
  font-size: 11px;
  color: var(--ink-500);
  word-break: break-all;
}

.transfer-item__remark {
  color: var(--ink-400);
}

.profile-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 300px;
  gap: 18px;
}

.profile-main {
  padding: 26px 28px;
}

.profile-hero {
  display: flex;
  align-items: center;
  gap: 18px;
  padding-bottom: 22px;
  border-bottom: 1px solid var(--line);
}

.profile-hero__avatar {
  display: grid;
  place-items: center;
  width: 76px;
  height: 76px;
  flex-shrink: 0;
  overflow: hidden;
  border-radius: 50%;
  background: var(--brand-700);
  color: #fff;
  font-size: 27px;
  font-weight: 700;
}

.profile-hero__avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.profile-hero__title {
  display: flex;
  align-items: center;
  gap: 10px;
}

.profile-hero__title h2 {
  font-size: 22px;
}

.profile-hero__info p {
  margin-top: 5px;
  font-size: 11.5px;
  color: var(--ink-500);
}

.profile-hero__info small {
  display: block;
  margin-top: 4px;
  font-size: 9.5px;
  color: var(--ink-300);
}

.section-title {
  margin: 8px 0 20px;
  font-size: 15px;
  font-weight: 600;
  color: var(--ink-700);
}

.profile-form {
  margin-top: 0;
}

.info-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 20px 24px;
}

.info-item {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.info-item__label {
  font-size: 12px;
  color: var(--ink-300);
}

.info-item__value {
  font-size: 14px;
  color: var(--ink-700);
  font-weight: 500;
}

.form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 20px 24px;
}

.form-grid :deep(.el-form-item) {
  margin-bottom: 0;
}

.readonly-field {
  display: flex;
  align-items: center;
  width: 100%;
  min-height: 36px;
  padding: 0 14px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--paper);
  color: var(--ink-500);
  font-size: 13px;
}

.readonly-field.is-muted {
  color: var(--ink-300);
}

.readonly-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
  margin-top: 24px;
}

.readonly-grid > div {
  padding: 14px 16px;
  border-radius: 10px;
  background: var(--paper);
}

.readonly-grid span {
  display: block;
  font-size: 11px;
  color: var(--ink-300);
}

.readonly-grid strong {
  display: block;
  margin-top: 6px;
  font-size: 13px;
  font-weight: 500;
  letter-spacing: 0.03em;
}

.form-tip {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 18px;
  font-size: 11px;
  color: var(--ink-300);
}

.form-tip--top {
  align-items: flex-start;
  margin: 0 0 18px;
}

.profile-side {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.side-card {
  padding: 20px;
}

.side-card__head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.side-card__icon {
  color: var(--brand-700);
}

.side-card__head h3 {
  font-size: 14px;
}

.side-card__text {
  margin-top: 10px;
  font-size: 10.5px;
  line-height: 1.8;
  color: var(--ink-500);
}

.verify-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 14px;
  padding: 10px 12px;
  border-radius: 9px;
  background: var(--paper);
  font-size: 11px;
  color: var(--ink-500);
}

@media (max-width: 980px) {
  .profile-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 640px) {
  .form-grid,
  .readonly-grid {
    grid-template-columns: 1fr;
  }
}
</style>
