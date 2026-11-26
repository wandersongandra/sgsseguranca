import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  DeleteDateColumn,
  ManyToOne,
  OneToMany,
  JoinColumn,
  Index,
} from 'typeorm';
import { Company } from '../../companies/entities/company.entity';
import { Profile } from '../../profiles/entities/profile.entity';
import { Site } from '../../sites/entities/site.entity';
import {
  UserAccessStatus,
  UserIdentityType,
} from '../constants/user-identity.constant';
import { UserSite } from './user-site.entity';

const isSqlite =
  process.env.DATABASE_TYPE === 'sqlite' ||
  process.env.DATABASE_TYPE === 'better-sqlite3';

@Entity('users')
@Index('UQ_users_id_company_id', ['id', 'company_id'], { unique: true })
@Index('IDX_users_auth_user_id_active', ['auth_user_id'], {
  unique: true,
  where: '"deleted_at" IS NULL AND "auth_user_id" IS NOT NULL',
})
@Index('UQ_users_email_company_active', ['email', 'company_id'], {
  unique: true,
  where: '"email" IS NOT NULL AND "deleted_at" IS NULL',
})
@Index('UQ_users_cpf_hash_active', ['cpf_hash'], {
  unique: true,
  where: '"cpf_hash" IS NOT NULL AND "deleted_at" IS NULL',
})
export class User {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  nome: string;

  @Column({ type: 'varchar', nullable: true, select: false })
  cpf: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true, select: false })
  cpf_hash?: string | null;

  @Column({ type: 'text', nullable: true, select: false })
  cpf_ciphertext?: string | null;

  // A unicidade real é garantida por índice parcial por empresa na migration.
  @Column({ nullable: true })
  email: string;

  @Column({ type: 'varchar', nullable: true })
  funcao: string | null;

  @Column({ select: false, nullable: true })
  password?: string;

  @Column({ type: 'uuid', nullable: true, select: false })
  auth_user_id?: string | null;

  @Column({
    type: 'varchar',
    length: 32,
    default: UserIdentityType.SYSTEM_USER,
  })
  identity_type: UserIdentityType;

  @Column({
    type: 'varchar',
    length: 32,
    default: UserAccessStatus.CREDENTIALED,
  })
  access_status: UserAccessStatus;

  @Column({ select: false, nullable: true })
  signature_pin_hash?: string;

  @Column({ select: false, nullable: true })
  signature_pin_salt?: string;

  @Column({ default: true })
  status: boolean;

  /** Consentimento explícito do usuário para processamento por IA (LGPD). */
  @Column({ default: false })
  ai_processing_consent: boolean;

  // Força troca de senha no primeiro login quando definido como true
  @Column({ default: false })
  must_change_password: boolean;

  @Column({
    type: isSqlite ? 'simple-json' : 'jsonb',
    nullable: false,
  })
  module_access_keys: string[];

  @ManyToOne(() => Company, (company) => company.users)
  @JoinColumn({ name: 'company_id' })
  company: Company;

  @Index('IDX_user_company_id', ['company_id'])
  @Column()
  company_id: string;

  @ManyToOne(() => Site)
  @JoinColumn({ name: 'site_id' })
  site: Site;

  @Index('IDX_user_site_id', ['site_id'])
  @Column({ nullable: true })
  site_id: string;

  @OneToMany(() => UserSite, (userSite) => userSite.user)
  site_links?: UserSite[];

  @ManyToOne(() => Profile, (profile) => profile.users)
  @JoinColumn({ name: 'profile_id' })
  profile: Profile;

  @Index('IDX_user_profile_id', ['profile_id'])
  @Column()
  profile_id: string;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;

  @DeleteDateColumn({ name: 'deleted_at', nullable: true })
  deletedAt: Date | null;
}
