import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  DeleteDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { Company } from '../../companies/entities/company.entity';

/**
 * Colunas de `sites`. Duas entidades usam esta base e só diferem na exclusão:
 * `Site`, o cadastro, esconde obras/setores removidos; `DocumentSite`, a obra
 * citada num documento, não.
 */
export abstract class SiteColumns {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  nome: string;

  @Column({ nullable: true })
  local: string;

  @Column({ nullable: true })
  endereco: string;

  @Column({ nullable: true })
  cidade: string;

  @Column({ nullable: true })
  estado: string;

  @Column({ default: true })
  status: boolean;

  @ManyToOne(() => Company, (company) => company.sites)
  @JoinColumn({ name: 'company_id' })
  company: Company;

  @Index('IDX_site_company_id', ['company_id'])
  @Column()
  company_id: string;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}

/**
 * Obra/setor como aparece em um documento (leitura apenas). Declarada antes de
 * `Site` para o TypeORM resolver a relação sem ocultar registros removidos.
 */
@Entity('sites', { synchronize: false })
export class DocumentSite extends SiteColumns {
  @Column({ name: 'deleted_at', type: 'timestamp', nullable: true })
  deleted_at?: Date | null;
}

@Entity('sites')
@Index('UQ_sites_id_company_id', ['id', 'company_id'], { unique: true })
export class Site extends SiteColumns {
  @DeleteDateColumn({ name: 'deleted_at', nullable: true })
  deleted_at?: Date | null;
}
