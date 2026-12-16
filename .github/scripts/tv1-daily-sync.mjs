import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const SOURCE_DIR = process.env.SOURCE_DIR || "/tmp/source-v3";
const TARGET_BRANCH = process.env.TARGET_BRANCH || "feat/tv1-core-auth";
const SYNC_MODE = process.env.SYNC_MODE || "auto";
const OVERRIDE_MAX_STEP = process.env.OVERRIDE_MAX_STEP || "";
const AUTHOR_NAME = process.env.GIT_AUTHOR_NAME || "202417221-LeDinhVinh";
const AUTHOR_EMAIL =
    process.env.GIT_AUTHOR_EMAIL ||
    "222845721+202417221-LeDinhVinh@users.noreply.github.com";

function git(args, opts = {}) {
    return execFileSync("git", args, {
        encoding: "utf8",
        stdio: opts.capture ? ["ignore", "pipe", "pipe"] : "inherit",
        ...opts,
    });
}

function getVnDateString() {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Ho_Chi_Minh",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).format(new Date());
}

function resolveMaxStep() {
    if (OVERRIDE_MAX_STEP.trim() !== "") {
        const parsed = Number(OVERRIDE_MAX_STEP.trim());
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 7) {
            throw new Error(`Invalid OVERRIDE_MAX_STEP: ${OVERRIDE_MAX_STEP}`);
        }
        return parsed;
    }

    if (SYNC_MODE === "all") {
        return 7;
    }

    const vnDate = getVnDateString();
    console.log(`[TV1 Sync] Current Asia/Ho_Chi_Minh date: ${vnDate}`);

    if (vnDate <= "2026-12-14") return 1;
    if (vnDate === "2026-12-15") return 2;
    if (vnDate === "2026-12-16") return 3;
    if (vnDate === "2026-12-17") return 4;
    if (vnDate === "2026-12-18") return 5;
    if (vnDate === "2026-12-19") return 6;
    return 7; // 2026-12-20 or later
}

function copyEntry(relPath) {
    const src = path.join(SOURCE_DIR, relPath);
    const dst = path.join(process.cwd(), relPath);
    if (!fs.existsSync(src)) {
        throw new Error(`Source path not found in v3 repo: ${relPath}`);
    }
    const stat = fs.statSync(src);
    if (stat.isDirectory()) {
        fs.mkdirSync(dst, { recursive: true });
        for (const entry of fs.readdirSync(src)) {
            copyEntry(path.join(relPath, entry));
        }
        return;
    }
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
}

function writeFile(relPath, content) {
    const dst = path.join(process.cwd(), relPath);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, content, "utf8");
}

// TV1-scoped barrel/wiring files so feat/tv1-core-auth never imports non-existent TV2-TV5 modules
const TV1_FILES = {
    "lib/domain/index.ts": `export * from "./shared";\nexport * from "./user";\n`,
    "lib/application/ports/repositories/index.ts": `export * from "./IRepository";\nexport * from "./IUserRepository";\n`,
    "lib/application/ports/index.ts": `export * from "./PasswordHasher";\nexport * from "./Clock";\nexport * from "./repositories";\n`,
    "lib/application/services/index.ts": `export * from "./AuthService";\n`,
    "lib/application/index.ts": `export * from "./ports";\nexport * from "./services";\n`,
    "lib/infrastructure/persistence/schemas/index.ts": `export * from "./UserSchema";\n`,
    "lib/infrastructure/index.ts": [
        `export * from "./persistence/MongoRepository";`,
        `export * from "./persistence/MongoUserRepository";`,
        `export * from "./persistence/inmemory/InMemoryRepositories";`,
        `export * from "./security/BcryptPasswordHasher";`,
        `export * from "./security/SystemClock";`,
        ``,
    ].join("\n"),
    "lib/infrastructure/persistence/inmemory/InMemoryRepositories.ts": `import { IUserRepository } from "../../../application/ports/repositories";
import { IRepository } from "../../../application/ports/repositories/IRepository";
import { Entity } from "../../../domain/shared/Entity";
import { User, Role } from "../../../domain/user";

let idCounter = 1;
function nextId(prefix = "id"): string {
    return \`\${prefix}_\${Date.now()}_\${idCounter++}\`;
}

export abstract class InMemoryRepository<
    TEntity extends Entity<TId>,
    TId = string
> implements IRepository<TEntity, TId> {
    protected readonly items = new Map<TId, TEntity>();
    protected abstract readonly idPrefix: string;

    public async findById(id: TId): Promise<TEntity | null> {
        return this.items.get(id) ?? null;
    }

    public async save(entity: TEntity): Promise<TEntity> {
        let id = entity.id;
        if (!id) {
            id = this.generateId();
            Object.defineProperty(entity, "_id", { value: id, writable: false });
        }
        this.items.set(id, entity);
        return entity;
    }

    public async delete(id: TId): Promise<boolean> {
        return this.items.delete(id);
    }

    public async findAll(): Promise<TEntity[]> {
        return this.all();
    }

    public async count(): Promise<number> {
        return this.items.size;
    }

    protected all(): TEntity[] {
        return Array.from(this.items.values());
    }

    protected generateId(): TId {
        return nextId(this.idPrefix) as unknown as TId;
    }
}

export class InMemoryUserRepository
    extends InMemoryRepository<User>
    implements IUserRepository
{
    protected readonly idPrefix: string = "user";

    public async findByEmail(email: string): Promise<User | null> {
        const normalized = email.trim().toLowerCase();
        return this.all().find((user) => user.email.value === normalized) ?? null;
    }

    public async updateRole(id: string, role: Role): Promise<User | null> {
        const user = this.items.get(id);
        if (!user) return null;
        Object.defineProperty(user, "_role", { value: role, writable: false });
        return user;
    }
}
`,
    "lib/container.ts": `import dbConnect from "./mongodb";
import { BcryptPasswordHasher } from "./infrastructure/security/BcryptPasswordHasher";
import { SystemClock } from "./infrastructure/security/SystemClock";
import { MongoUserRepository } from "./infrastructure/persistence/MongoUserRepository";
import { AuthService } from "./application/services/AuthService";
import { RegisterController } from "./http/controllers/auth/RegisterController";
import {
    UserSettingsController,
    UserPasswordController,
} from "./http/controllers/user/UserSettingsControllers";

/**
 * Dependency Injection Container and Composition Root (TV1 Core & Auth slice).
 * Additional services/controllers from TV2-TV5 are wired when merging into main.
 */
export class Container {
    private static instance: Container | null = null;

    public readonly passwordHasher: BcryptPasswordHasher;
    public readonly clock: SystemClock;
    public readonly userRepository: MongoUserRepository;
    public readonly authService: AuthService;
    public readonly registerController: RegisterController;
    public readonly userSettingsController: UserSettingsController;
    public readonly userPasswordController: UserPasswordController;

    private constructor() {
        if (process.env.MONGODB_URI) {
            dbConnect().catch((err) => console.error("[Container] MongoDB connection error:", err));
        }

        this.passwordHasher = new BcryptPasswordHasher();
        this.clock = new SystemClock();
        this.userRepository = new MongoUserRepository();
        this.authService = new AuthService(this.userRepository, this.passwordHasher);

        this.registerController = new RegisterController(this.authService);
        this.userSettingsController = new UserSettingsController(this.userRepository);
        this.userPasswordController = new UserPasswordController(
            this.userRepository,
            this.passwordHasher
        );
    }

    public static getInstance(): Container {
        if (!Container.instance) {
            Container.instance = new Container();
        }
        return Container.instance;
    }
}

export const container = Container.getInstance();
`,
};

const STEPS = [
    {
        step: 1,
        date: "2026-12-14",
        message: "chore: init Next.js 16, TypeScript, Tailwind v4 and Vitest setup",
        paths: [
            ".env.example",
            ".gitignore",
            "package.json",
            "package-lock.json",
            "next.config.ts",
            "tsconfig.json",
            "vitest.config.mjs",
            "postcss.config.mjs",
            "eslint.config.mjs",
            "proxy.ts",
            "types/next-auth.d.ts",
            "public/file.svg",
            "public/globe.svg",
            "public/next.svg",
            "public/vercel.svg",
            "public/window.svg",
            "assets/sat-png-4.png",
        ],
    },
    {
        step: 2,
        date: "2026-12-15",
        message: "feat(domain): add shared OOP primitives (Entity, ValueObject, Page, DomainError) and User hierarchy",
        paths: ["lib/domain/shared", "lib/domain/user"],
        generated: ["lib/domain/index.ts"],
    },
    {
        step: 3,
        date: "2026-12-16",
        message: "feat(infra): add MongoRepository template, User persistence, security adapters and HttpErrorMapper",
        paths: [
            "lib/mongodb.ts",
            "lib/application/ports/Clock.ts",
            "lib/application/ports/PasswordHasher.ts",
            "lib/application/ports/repositories/IRepository.ts",
            "lib/application/ports/repositories/IUserRepository.ts",
            "lib/infrastructure/security",
            "lib/infrastructure/persistence/MongoRepository.ts",
            "lib/infrastructure/persistence/MongoUserRepository.ts",
            "lib/infrastructure/persistence/schemas/UserSchema.ts",
            "lib/http/errors/HttpErrorMapper.ts",
        ],
        generated: [
            "lib/application/ports/repositories/index.ts",
            "lib/application/ports/index.ts",
            "lib/infrastructure/persistence/schemas/index.ts",
            "lib/infrastructure/persistence/inmemory/InMemoryRepositories.ts",
            "lib/infrastructure/index.ts",
        ],
    },
    {
        step: 4,
        date: "2026-12-17",
        message: "feat(auth): add BaseController, AuthService, NextAuth config, register and user settings APIs",
        paths: [
            "lib/application/services/AuthService.ts",
            "lib/authOptions.ts",
            "lib/axios.ts",
            "lib/apiPaths.ts",
            "lib/http/BaseController.ts",
            "lib/http/controllers/auth/RegisterController.ts",
            "lib/http/controllers/user/UserSettingsControllers.ts",
            "app/api/auth",
            "app/api/user",
        ],
        generated: [
            "lib/application/services/index.ts",
            "lib/application/index.ts",
            "lib/container.ts",
        ],
    },
    {
        step: 5,
        date: "2026-12-18",
        message: "feat(ui): add design system tokens, AppShell, Loading, BrandLogo and UI primitives",
        paths: [
            "app/globals.css",
            "app/layout.tsx",
            "app/favicon.ico",
            "components/AppShell.tsx",
            "components/AuthProvider.tsx",
            "components/BrandLogo.tsx",
            "components/Loading.tsx",
            "components/NavIcons.tsx",
            "components/ui",
        ],
    },
    {
        step: 6,
        date: "2026-12-19",
        message: "feat(ui): add auth, settings and home dashboard pages",
        paths: ["app/auth/page.tsx", "app/settings/page.tsx", "app/page.tsx"],
    },
    {
        step: 7,
        date: "2026-12-20",
        message: "test(domain): add OOP foundations unit tests and user/exception UML diagrams",
        paths: [
            "tests/unit/domain/oop-foundations.test.ts",
            "docs/uml/01a1-domain-users.mmd",
            "docs/uml/01a1-domain-users.png",
            "docs/uml/01a1-domain-users.svg",
            "docs/uml/08-exception-hierarchy.mmd",
            "docs/uml/08-exception-hierarchy.png",
            "docs/uml/08-exception-hierarchy.svg",
        ],
    },
];

function main() {
    const maxStep = resolveMaxStep();
    console.log(`[TV1 Sync] Target branch: ${TARGET_BRANCH}, maxStep: ${maxStep}`);

    git(["config", "user.name", AUTHOR_NAME]);
    git(["config", "user.email", AUTHOR_EMAIL]);

    // Check if target branch exists on origin
    const lsRemote = git(["ls-remote", "--heads", "origin", TARGET_BRANCH], {
        capture: true,
    }).trim();

    if (lsRemote) {
        git(["fetch", "origin", TARGET_BRANCH]);
        git(["checkout", "-B", TARGET_BRANCH, `origin/${TARGET_BRANCH}`]);
    } else {
        git(["checkout", "-b", TARGET_BRANCH, "main"]);
    }

    const logOutput = git(["log", "--format=%s"], { capture: true });
    const existingMessages = new Set(
        logOutput
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean)
    );

    let committedCount = 0;

    for (const def of STEPS) {
        if (def.step > maxStep) break;
        if (existingMessages.has(def.message)) {
            console.log(`[TV1 Sync] Step ${def.step} (${def.date}) already committed. Skipping.`);
            continue;
        }

        console.log(`[TV1 Sync] Applying Step ${def.step} (${def.date}): ${def.message}`);
        for (const p of def.paths) {
            copyEntry(p);
        }
        if (def.generated) {
            for (const g of def.generated) {
                writeFile(g, TV1_FILES[g]);
            }
        }

        git(["add", "-A"]);
        const status = git(["status", "--porcelain"], { capture: true }).trim();
        if (!status) {
            console.log(`[TV1 Sync] Step ${def.step} produced no file diff, creating empty skip note? Skipping.`);
            continue;
        }

        git(["commit", "-m", def.message]);
        committedCount += 1;
    }

    if (committedCount > 0) {
        console.log(`[TV1 Sync] Pushing ${committedCount} new commit(s) to origin/${TARGET_BRANCH}...`);
        git(["push", "-u", "origin", TARGET_BRANCH]);
    } else {
        console.log("[TV1 Sync] Nothing new to push today.");
    }
}

main();
