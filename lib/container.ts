import dbConnect from "./mongodb";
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
