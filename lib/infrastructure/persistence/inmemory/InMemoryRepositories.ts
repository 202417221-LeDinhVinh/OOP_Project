import { IUserRepository } from "../../../application/ports/repositories";
import { IRepository } from "../../../application/ports/repositories/IRepository";
import { Entity } from "../../../domain/shared/Entity";
import { User, Role } from "../../../domain/user";

let idCounter = 1;
function nextId(prefix = "id"): string {
    return `${prefix}_${Date.now()}_${idCounter++}`;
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
