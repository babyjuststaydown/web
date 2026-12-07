{
    ["Keybinds"] = {
        ["SilentAimTarget"]   = "C", ["TriggerbotTarget"] = "T", ["AimAssist"] = "Q",
        ["WalkSpeed"] = "N", ["JumpPower"] = "M", ["ESPToggle"] = "P",
        ["Fly"] = "F", ["ForceHit"] = "G", ["HitPartOverride"] = "L",
    },

    ["Checks"] = {
        ["ForSelection"] = {
            ["Knocked"] = false, ["Grabbed"] = false, ["Forcefield"] = false, ["Dead"] = true,
            ["SelfKnocked"] = false, ["SelfDead"] = false, ["WallCheck"] = false,
        },
        ["ForFeatures"] = {
            ["Knocked"] = false, ["Grabbed"] = true, ["Forcefield"] = false, ["Dead"] = false,
            ["SelfKnocked"] = true, ["SelfDead"] = true, ["WallCheck"] = false,
        },
    },

    ["Lighting"] = {
        ["FullBright"] = false,
        ["Ambient"] = false, --// Color3 to force, false to disable
        ["Skybox"] = "", --// ex. Purple
    },

    ["AntiStomp"] = { ["Enabled"] = false },

    ["AutoArmor"] = {
        ["Enabled"] = false,
        ["Type"] = "FullArmor", --// MediumArmor, HighMediumArmor, FullArmor
        ["Threshold"] = 30, --// autobuy below this
    },

    ["InfiniteZoom"] = { ["Enabled"] = false },
    ["ChatSpy"] = { ["Enabled"] = false },

    ["CustomCursor"] = {
        ["Enabled"] = false,
        ["CursorId"] = "12493805713", --// cursors.dev
        ["Animated"] = false,
        ["Frames"] = {
            "rbxassetid://124821953531726",
            "rbxassetid://101724107953996",
        },
        ["AnimatedCursorSizeX"] = 32,
        ["AnimatedCursorSizeY"] = 32,
        ["FrameRate"] = 0.1,
    },

    ["FieldOfVision"] = { ["Enabled"] = false, ["Value"] = 120 },

    --[[
    ["Notifications"] = {
        ["Enabled"] = true,
        ["HitDetect"] = true,
    },
    ]]

    ["Main"] = {
        ["TargetArea"] = {
            ["Visible"] = false,
            ["Type"] = "2D", --// 2D, 3D
            ["ScreenArea"] = { ["X"] = math.huge, ["Y"] = math.huge },
            ["WorldArea"] = { ["X"] = math.huge, ["Y"] = math.huge, ["Z"] = math.huge },
        },
        ["Features"] = {
            ["SilentAim"] = "Manual", --// Manual, Automatic
            ["AimAssist"] = "Manual",
            ["Triggerbot"] = "Manual",
        },
    },

    ["SilentAim"] = {
        ["Enabled"] = true,
        ["Selection"] = "Target",
        ["MaxRange"] = math.huge,
        ["HitPart"] = "HumanoidRootPart", --// Nearest Point, Nearest Part, Head, HumanoidRootPart
        ["NearestPoint"] = {
            ["Plane"] = "Full", --// Vertical, Full
            ["Offset"] = 1, --// 0 = edge, 1 = center
            ["Precision"] = 1, --// 1 = instant, 0.5 = balanced, 0.01 = gradual
        },
        ["Prediction"] = { ["Enabled"] = false, ["Value"] = 0 },
        ["FOV"] = { ["Enabled"] = false, ["Visible"] = false, ["Size"] = math.huge },
        ["HitChance"] = 100,
        ["Rage"] = false,
        ["RageTool"] = "[Revolver]",
        ["RageDesyncDistance"] = 1000000000,
        ["RageAutoStomp"] = true,
    },

    ["AimAssist"] = {
        ["Enabled"] = true,
        ["Mode"] = "Toggle",
        ["Smoothing"] = 1,
        ["MaxRange"] = math.huge,
        ["HitPart"] = "HumanoidRootPart",
        ["Prediction"] = { ["Enabled"] = true, ["Value"] = 0 },
    },

    ["Triggerbot"] = {
        ["Enabled"] = true,
        ["Selection"] = "Target",
        ["Delay"] = 0,
        ["MaxRange"] = 100000,
        ["FOVSize"] = 100,
        ["Activation"] = "Toggle",
        ["Prediction"] = { ["Enabled"] = false, ["Value"] = 0 },
    },

    ["DelayChanger"] = {
        ["Enabled"] = false,
        ["Weapons"] = {
            ["[Double-Barrel SG]"] = 0,
            ["[Revolver]"] = 0,
            ["[TacticalShotgun]"] = 0,
        },
    },

    ["DoubleTap"] = {
        ["Enabled"] = false,
        ["Weapons"] = { "[Revolver]", "[Double-Barrel SG]" },
    },

    ["AntiAntiViewer"] = { ["Enabled"] = true },
    ["RangeEnhancer"] = { ["Enabled"] = false, ["Range"] = 100000 },

    ["ESP"] = {
        ["Enabled"] = true,
        ["TextSize"] = 13,
        ["Font"] = 4, --// 0 = UI, 1 = System, 2 = Plex, 3 = Monospace, 4 = Bold
        ["Color"] = Color3.fromRGB(255, 255, 255),
        ["LockedColor"] = Color3.fromRGB(255, 0, 0),
        ["ShowName"] = true,
        ["ShowHealth"] = true,
    },

    ["Movement"] = {
        ["WalkSpeed"] = { ["Enabled"] = true, ["Value"] = 900 },
        ["JumpPower"] = { ["Enabled"] = false, ["Value"] = 300 },
        ["Fly"] = { ["Enabled"] = true, ["Value"] = 50, ["Smooth"] = true },
        ["AntiFall"] = false,
        ["NoJumpCooldown"] = true,
    },

    ["Panel"] = {
        ["Enabled"] = true,
        ["Color"] = Color3.fromRGB(0, 0, 255),
        ["ShowTarget"] = true,
        ["ShowHealth"] = true,
        ["ShowArmor"] = true,
        ["ShowDistance"] = true,
        ["ShowTool"] = true,
        ["ShowFeatures"] = true,
        ["HideBG"] = true,
    },

    ["SkinModifications"] = {
        ["Enabled"] = false,
        ["Weapons"] = {
            ["[Revolver]"] = "Galaxy",
            ["[Double-Barrel SG]"] = "Galaxy",
            ["[TacticalShotgun]"] = "Galaxy",
            ["[Knife]"] = "Love Kukri",
        },
    },

    ["CharacterChanger"] = {
        ["Enabled"] = false,
        ["Username"] = "",
    },

    ["SpectateTarget"] = { ["Enabled"] = true, ["Keybind"] = "L" },
    ["PanicGround"] = { ["Enabled"] = true, ["Keybind"] = "Minus" },

    ["OrbitTarget"] = {
        ["Enabled"] = false,
        ["Keybind"] = "Y",
        ["Speed"] = 100,
        ["Radius"] = 6,
        ["Mode"] = "Figure8", --// Circle, Figure8, Vertical, Spiral
    },

    ["CustomCharacter"] = {
        ["Enabled"] = false,
        ["OnlyOnLocked"] = true,
        ["Model"] = "Sanic",
        ["KeybindEnabled"] = false,
        ["Keybind"] = "U",
    },

    ["Misc"] = {
        ["Wallbang"] = false, --// das hood
        ["BulletTP"] = false, --// das hood, dont stack with InfiniteRange
        ["InfiniteRange"] = false, --// das hood
        ["ForceHit"] = false, -- // Forcefully registers your shots [WORK IN PROGRESS]
        ["DamageMultiplier"] = 1, --// 1 = normal, 2 = 2x, 5 = 5x
        ["DamageMultiExclude"] = { "[Revolver]" },
    },

    ["HitboxExpander"] = {
        ["Enabled"] = false,
        ["Mode"] = "Target", --// Target, All
        ["Size"] = 15, --// studs
        ["Part"] = "HumanoidRootPart",
    },

    ["Desync"] = {
        ["Enabled"] = false,
        ["Keybind"] = "V",
        ["Offset"] = 15, --// studs
        ["Mode"] = "Jitter", --// Static, Jitter
        ["JitterRange"] = 300,
        ["PauseOnAttack"] = true,
    },

    ["Csync"] = {
        ["Enabled"] = false,
        ["Keybind"] = "Z",
        ["Offset"] = 1000000,
        ["Mode"] = "Void", --// Random, Void
        ["VoidMode"] = 1, --// 1-5
        ["PauseOnAttack"] = true,
    },

    ["Emotes"] = {
        ["Enabled"] = false,
        ["OnlyOnLocked"] = false,
        ["Emote"] = "GangnamStyle", --// Random, TakeTheL, Floss, DolphinDance, GangnamStyle
        ["AnimSpeed"] = 2, --// 1 = normal
        ["KeybindEnabled"] = true,
        ["Keybind"] = "H",
    },

    ["Fling"] = {
        ["Enabled"] = true,
        ["Keybind"] = "B",
        ["Mode"] = "Hard",
    },

    ["SpreadModifications"] = {
        ["Enabled"] = false,
        ["Weapons"] = {
            ["[Double-Barrel SG]"] = 0,
            ["[TacticalShotgun]"] = 0,
            ["[Shotgun]"] = 0,
        },
    },
}
