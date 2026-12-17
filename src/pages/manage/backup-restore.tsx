import {
  HStack,
  Button,
  VStack,
  Text,
  Switch as HopeSwitch,
  Input,
  FormControl,
  FormLabel,
  Flex,
} from "@hope-ui/solid"
import { r, handleRespWithoutNotify, notify } from "~/utils"
import { useFetch, useManageTitle, useT } from "~/hooks"
import { PResp } from "~/types"
import { createSignal, For } from "solid-js"
import crypto from "crypto-js"

interface BackupData {
  encrypted: string
  settings: any[]
  users: any[]
  storages: any[]
  metas: any[]
  labels: any[]
  label_file_bindings: any[]
  roles: any[]
}

interface RestoreResult {
  restored_users: number
  warnings?: string[]
}

type LogType = "success" | "error" | "info"
const LogMap = {
  success: { icon: "✅", color: "$success9" },
  error: { icon: "❌", color: "$danger9" },
  info: { icon: "ℹ️", color: "$info9" },
}

const Log = (props: { msg: string; type: LogType }) => (
  <HStack w="$full" spacing="$1">
    <Text>{LogMap[props.type].icon}</Text>
    <Text color={LogMap[props.type].color}>{props.msg}</Text>
  </HStack>
)

const BackupRestore = () => {
  const [override, setOverride] = createSignal(true)
  const [password, setPassword] = createSignal("")
  const t = useT()
  useManageTitle("manage.sidemenu.backup-restore")
  let logRef: HTMLDivElement
  const [log, setLog] = createSignal<{ type: LogType; msg: string }[]>([])
  const appendLog = (msg: string, type: LogType) => {
    setLog((prev) => [...prev, { type, msg }])
    if (logRef) logRef.scrollTop = logRef.scrollHeight
  }

  const [backupLoading, exportBackup] = useFetch(
    (): PResp<BackupData> => r.get("/admin/backup/export"),
  )
  const [restoreLoading, restoreBackup] = useFetch(
    (payload: { data: BackupData; override: boolean }): PResp<RestoreResult> =>
      r.post("/admin/backup/restore", payload),
  )

  function encrypt(data: any, key: string): any {
    if (key === "") return data
    const encryptedJSON = crypto.AES.encrypt(
      JSON.stringify(data),
      key,
    ).toString()
    return crypto.enc.Base64.stringify(crypto.enc.Utf8.parse(encryptedJSON))
  }

  function decrypt(
    data: any,
    key: string,
    raw: boolean,
    encrypted: boolean,
  ): any {
    if (!encrypted) return data
    const encryptedJSON = crypto.enc.Base64.parse(data).toString(
      crypto.enc.Utf8,
    )
    const plaintext = crypto.AES.decrypt(encryptedJSON, key).toString(
      crypto.enc.Utf8,
    )
    if (raw) return plaintext
    return JSON.parse(plaintext)
  }

  const backup = async (): Promise<boolean> => {
    appendLog(t("br.start_backup"), "info")
    try {
      const response = await exportBackup()
      let exported = false
      handleRespWithoutNotify(
        response,
        (data) => {
          const allData: BackupData = {
            ...data,
            encrypted:
              password() === "" ? "" : encrypt("encrypted", password()),
          }
          for (const key of [
            "settings",
            "users",
            "storages",
            "metas",
            "labels",
            "label_file_bindings",
            "roles",
          ] as const) {
            allData[key] = (allData[key] || []).map((item) => {
              const encryptedItem: Record<string, any> = { ...item }
              for (const field of Object.keys(encryptedItem)) {
                encryptedItem[field] = encrypt(encryptedItem[field], password())
              }
              return encryptedItem
            })
          }
          download(`alist_backup_${new Date().toLocaleString()}.json`, allData)
          appendLog(t("br.finish_backup"), "success")
          exported = true
        },
        (message) =>
          appendLog(
            `${t("br.failed_backup_item", { item: "data" })}:${message}`,
            "error",
          ),
      )
      return exported
    } catch (error) {
      appendLog(String(error), "error")
      return false
    }
  }

  const restore = async () => {
    appendLog(t("br.start_restore"), "info")
    const fileInput = document.createElement("input")
    fileInput.type = "file"
    fileInput.accept = "application/json"
    fileInput.onchange = async (event) => {
      const files = (event.target as HTMLInputElement).files
      if (!files || files.length === 0) {
        notify.warning(t("br.no_file"))
        return
      }
      const reader = new FileReader()
      reader.onerror = () =>
        appendLog("Failed to read the selected backup file", "error")
      reader.onload = async () => {
        try {
          const parsed = JSON.parse(reader.result as string)
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new Error("Invalid backup file")
          }
          const data = parsed as BackupData
          const encrypted = Boolean(data.encrypted)
          if (
            encrypted &&
            decrypt(data.encrypted, password(), true, true) !== '"encrypted"'
          ) {
            appendLog(t("br.wrong_encrypt_password"), "error")
            return
          }
          for (const key of [
            "settings",
            "users",
            "storages",
            "metas",
            "labels",
            "label_file_bindings",
            "roles",
          ] as const) {
            const rows = (data as any)[key] || []
            if (!Array.isArray(rows)) {
              throw new Error(`Invalid backup data: ${key} must be an array`)
            }
            for (const row of rows) {
              for (const field of Object.keys(row)) {
                row[field] = decrypt(row[field], password(), false, encrypted)
              }
            }
            ;(data as any)[key] = rows
          }

          if (override() && !(await backup())) {
            appendLog(
              "Restore cancelled because the safety backup failed",
              "error",
            )
            return
          }
          await handleRespWithoutNotify(
            await restoreBackup({ data, override: override() }),
            (result) => {
              appendLog(t("br.finish_restore"), "success")
              for (const warning of result.warnings || []) {
                appendLog(warning, "info")
              }
            },
            (message) =>
              appendLog(
                `${t("br.failed_restore_item", { item: "data" })}:${message}`,
                "error",
              ),
          )
        } catch (error) {
          appendLog(String(error), "error")
        }
      }
      reader.readAsText(files[0])
    }
    fileInput.click()
  }

  return (
    <VStack spacing="$2" w="$full">
      <HStack spacing="$2" w="$full">
        <Button loading={backupLoading()} onClick={backup} colorScheme="accent">
          {t("br.backup")}
        </Button>
        <Button loading={restoreLoading()} onClick={restore}>
          {t("br.restore")}
        </Button>
      </HStack>
      <FormControl w="$full" display="flex" flexDirection="column">
        <Flex w="$full" direction="column" gap="$1">
          <FormLabel for="restore-override">{t("br.override")}</FormLabel>
          <HopeSwitch
            id="restore-override"
            checked={override()}
            onChange={(event: { currentTarget: HTMLInputElement }) =>
              setOverride(event.currentTarget.checked)
            }
          />
          <FormLabel for="password">{t("br.encrypt_password")}</FormLabel>
          <Input
            id="password"
            type="password"
            placeholder={t("br.encrypt_password_placeholder")}
            onInput={(event) => setPassword(event.currentTarget.value)}
          />
        </Flex>
      </FormControl>
      <VStack
        p="$2"
        ref={logRef!}
        w="$full"
        alignItems="start"
        rounded="$md"
        h="70vh"
        bg="$neutral3"
        overflowY="auto"
        spacing="$1"
      >
        <For each={log()}>{(item) => <Log {...item} />}</For>
      </VStack>
    </VStack>
  )
}

function download(filename: string, data: any) {
  const file = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json",
  })
  const url = URL.createObjectURL(file)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

export default BackupRestore
