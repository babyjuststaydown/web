export const CELINE_LOADER_URL =
  'https://api.jnkie.com/api/v1/luascripts/public/9c7e2f3e21fd405a1ef4d731ddcfad4c82f07c369b5df9748ae1e4d864a95c2d/download';

export function buildStarterScript(
  configSource: string,
  licenseKey: string | null | undefined,
  baseUrl: string,
  syncToken: string
): string {
  const safeKey = (licenseKey || 'YOUR_LICENSE_KEY').replace(/"/g, '\\"');
  const safeUrl = baseUrl.replace(/"/g, '\\"');
  const safeToken = syncToken.replace(/"/g, '\\"');

  return `SCRIPT_KEY = "${safeKey}"
getgenv().celineDashboardUrl = "${safeUrl}"
getgenv().celineDashboardToken = "${safeToken}"

shared.Celine = ${configSource.trim()}

loadstring(game:HttpGet("${CELINE_LOADER_URL}"))()
`;
}

export function buildInGameSyncLua(baseUrl: string, syncToken: string): string {
  const safeUrl = baseUrl.replace(/"/g, '\\"');
  const safeToken = syncToken.replace(/"/g, '\\"');

  return `--// =========================================================================
--// CELINE LIVE DASHBOARD CONFIG SYNC (Append to the bottom of src.txt)
--// =========================================================================
do
    local HttpService = game:GetService("HttpService")
    local RunService = game:GetService("RunService")
    local Players = game:GetService("Players")
    local TextChatService = game:GetService("TextChatService")

    local dashUrl = getgenv().celineDashboardUrl or "${safeUrl}"
    local dashToken = getgenv().celineDashboardToken or "${safeToken}"

    if type(getgenv()._celineDashSync) == "table" then
        getgenv()._celineDashSync.running = false
        if type(getgenv()._celineDashSync.connections) == "table" then
            for _, conn in ipairs(getgenv()._celineDashSync.connections) do
                pcall(function() conn:Disconnect() end)
            end
        end
    end

    local syncState = {
        running = true,
        version = tonumber(getgenv()._celineDashVersion) or 0,
        connections = {},
    }
    getgenv()._celineDashSync = syncState

    local function isArrayTable(tbl)
        if type(tbl) ~= "table" then return false end
        local count = 0
        for k in pairs(tbl) do
            if type(k) ~= "number" or k < 1 or k % 1 ~= 0 then
                return false
            end
            count = count + 1
        end
        return count == #tbl
    end

    local function deepCopyTable(src)
        if type(src) ~= "table" then return src end
        local copy = {}
        for k, v in pairs(src) do
            copy[k] = deepCopyTable(v)
        end
        return copy
    end

    -- Mutates the existing target table in place so Config / external proxies stay attached.
    -- Array tables are replaced wholesale; dictionary tables are merged key-by-key.
    local function mergeInPlace(target, incoming)
        if type(target) ~= "table" or type(incoming) ~= "table" then
            return
        end
        for k, v in pairs(incoming) do
            if type(v) == "table" then
                if isArrayTable(v) then
                    target[k] = deepCopyTable(v)
                else
                    if type(target[k]) ~= "table" or isArrayTable(target[k]) then
                        target[k] = {}
                    end
                    mergeInPlace(target[k], v)
                end
            else
                target[k] = v
            end
        end
    end

    local function decodeJson(raw)
        local ok, data = pcall(function()
            return HttpService:JSONDecode(raw)
        end)
        if ok and type(data) == "table" then
            return data
        end
        if type(json) == "table" and type(json.decode) == "function" then
            local ok2, data2 = pcall(json.decode, raw)
            if ok2 and type(data2) == "table" then
                return data2
            end
        end
        return nil
    end

    local function diffChangedTopKeys(prevCfg, nextCfg)
        if type(GetChangedKeys) == "function" then
            local ok, res = pcall(GetChangedKeys, prevCfg, nextCfg)
            if ok and type(res) == "table" then
                return res
            end
        end
        local changed = {}
        if type(prevCfg) ~= "table" or type(nextCfg) ~= "table" then
            for k in pairs(nextCfg or {}) do
                changed[k] = true
            end
            return changed
        end
        for k, v in pairs(nextCfg) do
            if prevCfg[k] ~= v then
                changed[k] = true
            end
        end
        return changed
    end

    local function applyRuntimeSideEffects(changedKeys, cfg)
        local localPlayer = (type(LP) == "userdata" and LP) or Players.LocalPlayer

        if changedKeys["SkinModifications"] then
            pcall(function()
                if type(SkinApplied) == "table" then
                    table.clear(SkinApplied)
                end
                if localPlayer and localPlayer.Character then
                    for _, item in ipairs(localPlayer.Character:GetChildren()) do
                        if item:IsA("Tool") then
                            if type(CleanKnife) == "function" then pcall(CleanKnife, item) end
                            if type(ApplySkinToTool) == "function" then pcall(ApplySkinToTool, item) end
                        end
                    end
                end
                if localPlayer then
                    local bp = localPlayer:FindFirstChildOfClass("Backpack")
                    if bp then
                        for _, item in ipairs(bp:GetChildren()) do
                            if item:IsA("Tool") then
                                if type(CleanKnife) == "function" then pcall(CleanKnife, item) end
                                if type(ApplySkinToTool) == "function" then pcall(ApplySkinToTool, item) end
                            end
                        end
                    end
                end
            end)
        end

        if changedKeys["CharacterChanger"] then
            pcall(function()
                if type(WatchCharacter) == "function" and localPlayer and localPlayer.Character then
                    WatchCharacter(localPlayer.Character)
                end
            end)
        end

        if changedKeys["ChatSpy"] and type(cfg.ChatSpy) == "table" then
            pcall(function()
                local chatCfg = TextChatService:FindFirstChildOfClass("ChatWindowConfiguration")
                if chatCfg then
                    chatCfg.Enabled = cfg.ChatSpy.Enabled == true
                end
            end)
        end

        if changedKeys["CustomCursor"] and type(cfg.CustomCursor) == "table" then
            pcall(function()
                if getgenv()._celineDashCursorConn then
                    getgenv()._celineDashCursorConn:Disconnect()
                    getgenv()._celineDashCursorConn = nil
                end
                local mouse = localPlayer and localPlayer:GetMouse()
                if cfg.CustomCursor.Enabled and mouse then
                    if cfg.CustomCursor.Animated and type(cfg.CustomCursor.Frames) == "table" and #cfg.CustomCursor.Frames > 0 then
                        local idx, lastStep = 1, 0
                        local rate = tonumber(cfg.CustomCursor.FrameRate) or 0.1
                        local conn = RunService.RenderStepped:Connect(function()
                            if not syncState.running then return end
                            local now = os.clock()
                            if now - lastStep >= rate then
                                lastStep = now
                                idx = (idx % #cfg.CustomCursor.Frames) + 1
                                mouse.Icon = tostring(cfg.CustomCursor.Frames[idx])
                            end
                        end)
                        getgenv()._celineDashCursorConn = conn
                        table.insert(syncState.connections, conn)
                    elseif cfg.CustomCursor.CursorId then
                        mouse.Icon = "rbxassetid://" .. tostring(cfg.CustomCursor.CursorId)
                    end
                elseif mouse then
                    mouse.Icon = ""
                end
            end)
        end
    end

    task.spawn(function()
        while syncState.running do
            local ok = pcall(function()
                local url = string.format(
                    "%s/api/poll?since=%d&token=%s",
                    dashUrl,
                    syncState.version,
                    HttpService:UrlEncode(dashToken)
                )
                local raw = game:HttpGet(url)
                local res = decodeJson(raw)
                if type(res) ~= "table" then return end

                if res.changed and type(res.source) == "string" then
                    local fn = loadstring("return " .. res.source)
                    if type(fn) ~= "function" then return end
                    local evalOk, parsed = pcall(fn)
                    if not evalOk or type(parsed) ~= "table" then return end

                    local liveCfg = (type(_celineLiveCfg) == "function" and _celineLiveCfg())
                        or shared.Celine
                        or getgenv().celinetootuff
                    if type(liveCfg) ~= "table" then
                        shared.Celine = parsed
                        liveCfg = shared.Celine
                    else
                        local prevSnapshot = deepCopyTable(getgenv()._celinetootuffPrevConfig or liveCfg)
                        mergeInPlace(liveCfg, parsed)
                        local changedKeys = diffChangedTopKeys(prevSnapshot, liveCfg)
                        applyRuntimeSideEffects(changedKeys, liveCfg)
                    end

                    getgenv()._celinetootuffPrevConfig = deepCopyTable(liveCfg)
                    syncState.version = tonumber(res.version) or (syncState.version + 1)
                    getgenv()._celineDashVersion = syncState.version
                    print("[celine] dashboard config applied v " .. tostring(syncState.version))
                elseif res.version then
                    syncState.version = tonumber(res.version) or syncState.version
                    getgenv()._celineDashVersion = syncState.version
                end
            end)
            local stepWait = (type(wait_t) == "function" and wait_t) or task.wait
            stepWait(ok and 3 or 5)
        end
    end)
end
`;
}

export const INFINITE_RANGE_PATCH_LUA = `--// =========================================================================
--// Misc.InfiniteRange — GunHandler.shoot Call-Time Wrapper Patch
--// Checks Config.Misc.InfiniteRange on every shot; safe across script re-runs.
--// =========================================================================
do
    if not getgenv()._celineInfRangeHooked then
        local ReplicatedStorage = game:GetService("ReplicatedStorage")
        local okMod, GunHandler = pcall(function()
            local modules = ReplicatedStorage:FindFirstChild("Modules")
            local mod = modules and modules:FindFirstChild("GunHandler")
            return mod and require(mod)
        end)

        if okMod and type(GunHandler) == "table" and type(GunHandler.shoot) == "function" then
            getgenv()._celineInfRangeHooked = true
            local origShoot = GunHandler.shoot

            GunHandler.shoot = function(shootArgs, ...)
                local liveCfg = (type(_celineLiveCfg) == "function" and _celineLiveCfg())
                    or shared.Celine
                    or getgenv().celinetootuff
                local infRange = type(liveCfg) == "table"
                    and type(liveCfg.Misc) == "table"
                    and liveCfg.Misc.InfiniteRange == true

                if infRange and type(shootArgs) == "table" then
                    if shootArgs.Range ~= nil then shootArgs.Range = 9e9 end
                    if shootArgs.MaxRange ~= nil then shootArgs.MaxRange = 9e9 end
                    if shootArgs.range ~= nil then shootArgs.range = 9e9 end
                end

                return origShoot(shootArgs, ...)
            end
        end
    end
end
`;
