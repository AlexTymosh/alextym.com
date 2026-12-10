"use client";
import Link from "next/link";
import Image from "next/image";
import { TemplatePreview } from "../decor/TemplateStage";
import { templateScene } from "../decor/templates";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { createTranslator, type MessageKey } from "../i18n/messages";
import { ROOM_ROOT } from "../room-transport";
import { roomRequest, RoomRequestError, INTERIORS, ROLES, type Room, type RoomPerson, type Identity, type Catalogue, type Limits, type Interior, type Role } from "./client";
import styles from "./rooms.module.css";
import { PostcardDialog } from "../social/PostcardDialog";
import { Calendar } from "../social/Calendar";
import { RoomIcon } from "../social/RoomIcon";
import { MeetingPanel } from "../social/MeetingPanel";
import { SocialPanel } from "../social/SocialPanel";
import { InvitationInbox } from "../social/Discovery";
import type { Social } from "../social/types";
import { RoomTiles } from "./RoomTiles";
import {PalettePicker,usePalette} from "../design-system/Palette";
import {useHubAppearance} from "../design-system/useHubAppearance";
import {AppHeader,canManagePlatform,PlatformButton,PlatformField,PlatformInput,PlatformPageHeader,PlatformPageLayout} from "../design-system/PlatformPrimitives";
import platformStyles from "../design-system/platform.module.css";
import {RoomCover} from "./catalogue/RoomCover";
import {CatalogueAdmin} from "../activities/PlatformCatalogueAdmin";
import {DesignGallery} from "../design-system/DesignGallery";
import hubStyles from "../design-system/hub.module.css";
import {SocialHubShell,HubSearch,useHubRail,type HubPage} from "./catalogue/SocialHubShell";
import {HubIcon} from "./catalogue/HubIcon";
import {RoomLibrary} from "./catalogue/RoomLibrary";
import {useHubActivity,useSocialRail,useLocalClock} from "./catalogue/useHubActivity";
import {HubBell,SocialActivity,type AccountSource} from "./catalogue/SocialActivity";
import {emptyGroups,groupHeading,acceptGroupSnapshot,projectGroupSnapshot,type GroupAction,type RoomGroups} from "./catalogue/groups";
import type {CatalogueFilter} from "./catalogue/selectors";
import {OffRoomEditor,type RoomManagementProps} from "../experience/OffRoomEditor";
import {CreatorRequestPanel} from "../experience/Panels";
import {CirclePicker,type Selection} from "../experience/CirclePicker";
import {defaultSelection,emptySelection,hasInvitations,invitationPayload,selectedCount} from "../experience/invite-selection";
import {BackdropPicker,templateBackdrop} from "../experience/Backdrop";
import {PlaceChoice,PlacesPanel} from "../experience/Places";
import {CatalogueSettings,defaultActivities,type RoomActivities} from "../activities/Catalogue";
import {GamesCatalogue} from "../activities/GamesCatalogue";
import {UnfinishedGames} from "../activities/UnfinishedGames";

const t = createTranslator("ru");
export type Authenticate = (mode: "login" | "register" | "google", email: string, password: string) => Promise<"signed-in" | "verify-email">;
type Props = { slug?: string; token?: string; authenticate: Authenticate; signOut: () => Promise<void> };
const errorKeys = new Set<MessageKey>(["error.AUTH_REQUIRED", "error.ACCESS_DENIED", "error.ROOM_NOT_FOUND", "error.INVITE_INVALID", "error.OWNER_LIMIT", "error.SLUG_TAKEN", "error.STALE_VERSION", "error.CAPACITY_LIMIT", "error.CAPACITY_OCCUPIED", "error.NOTIFICATION_CONSENT", "error.INBOX_LIMIT", "error.STORAGE_LIMIT", "error.MEMBERSHIP_LIMIT", "error.INVITE_LIMIT", "error.CREATOR_REQUIRED", "error.TRANSFER_INVALID", "error.REQUEST_CONFLICT", "error.INVALID_REQUEST", "error.INVALID_MEMBER", "error.ROOM_ARCHIVED"]);
function errorMessage(error: unknown): string {
  if (error instanceof RoomRequestError) {
    const key = `error.${error.code}` as MessageKey;
    if (errorKeys.has(key)) return t(key);
    if (error.status === 401) return t("error.AUTH_REQUIRED");
    if (error.status === 403 || error.status === 404) return t("error.ACCESS_DENIED");
  }
  return t("error.UNAVAILABLE");
}
function command() { return { request_id: crypto.randomUUID() }; }
function FormPanel({ title, children }: { title: string; children: ReactNode }) { return <section className={styles.panel}><h2>{title}</h2>{children}</section>; }

function Login({ authenticate,onAuthenticated }: { authenticate: Authenticate;onAuthenticated?:()=>Promise<void> }) {
  const [email, setEmail] = useState(""); const [password, setPassword] = useState("");
  const [register, setRegister] = useState(false); const [busy, setBusy] = useState(false); const [notice, setNotice] = useState("");
  async function login(mode: "login" | "register" | "google") {
    if (busy) return;
    setBusy(true); setNotice("");
    try {
      const outcome = await authenticate(mode, email, password);
      if (outcome === "signed-in") {if(onAuthenticated)await onAuthenticated();else window.location.reload();}
      else { setNotice(t("auth.verify")); setRegister(false); setPassword(""); }
    } catch { setNotice(t("auth.failed")); }
    finally { setBusy(false); }
  }
  return <FormPanel title={t("auth.title")}>
    <p>{t("auth.description")}</p>
    <form className={styles.form} onSubmit={e => { e.preventDefault(); void login(register ? "register" : "login"); }}>
      <label>{t("auth.email")}<input required type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} /></label>
      <label>{t("auth.password")}<input required type="password" autoComplete={register ? "new-password" : "current-password"} minLength={register ? 8 : undefined} maxLength={128} value={password} onChange={e => setPassword(e.target.value)} /></label>
      <button disabled={busy} type="submit">{t(register ? "auth.register" : "auth.login")}</button>
      <button disabled={busy} type="button" onClick={() => setRegister(!register)}>{t(register ? "auth.login" : "auth.register")}</button>
      <button disabled={busy} type="button" onClick={() => void login("google")}>{t("auth.google")}</button>
    </form>{notice && <p role="status">{notice}</p>}
  </FormPanel>;
}
function RoomForm({ initial, busy, ceiling, onSubmit, onInterior, onCapacity, inviteAccount, studio=false }: { inviteAccount?:AccountSource; initial?: Room; busy: boolean; ceiling: number; onInterior?:(interior:Interior)=>void; onCapacity?:(capacity:number)=>void; studio?:boolean; onSubmit: (data: { name: string; slug: string; capacity: number; interior: Interior; activities:RoomActivities } & Partial<Selection> & {place_id?:string|null;new_place_name?:string|null}) => void }) {
  const [name, setName] = useState(initial?.name ?? ""); const [slug, setSlug] = useState(initial?.slug ?? "");
  const [capacity, setCapacity] = useState(initial?.capacity ?? Math.min(3, ceiling)); const [interior, setInterior] = useState<Interior>(initial?.interior ?? "window_house");
  const [activities,setActivities]=useState<RoomActivities>(initial?.activities??defaultActivities);
  const [selection,setSelection]=useState<Selection>(()=>initial?emptySelection():defaultSelection());
  const invitesReady=!!initial||!hasInvitations(selection)||!!inviteAccount?.data;
  const invitationCount=selectedCount(selection,inviteAccount?.data?.friends.filter(f=>f.status==="accepted")??[]);
  const [place,setPlace]=useState(""),[newPlaceName,setNewPlaceName]=useState("");
  const [step,setStep]=useState(0),[quick,setQuick]=useState(false);
  const studioMode=studio&&!initial;
  const formRef=useRef<HTMLFormElement>(null),stepLabels=["platform.studio_basics","platform.studio_interior","platform.studio_access","platform.studio_activities"] as const;
  const choices=(initial&&!INTERIORS.includes(initial.interior)?[initial.interior,...INTERIORS]:INTERIORS);
  function chooseInterior(value:Interior){setInterior(value);onInterior?.(value);if(value==="gazebo_v19"&&capacity>6){setCapacity(6);onCapacity?.(6);}}
  function invalidControl(root:ParentNode|null){return root?Array.from(root.querySelectorAll<HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement>("input,select,textarea")).find(input=>input.willValidate&&!input.validity.valid):undefined;}
  function next(){const invalid=invalidControl(formRef.current?.querySelector(`[data-studio-step="${step}"]`)??null);if(invalid){invalid.reportValidity();return;}setStep(old=>Math.min(3,old+1));}
  function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();if(busy)return;if(studioMode){if(!quick&&step<3){next();return;}const invalid=invalidControl(e.currentTarget);if(invalid){const section=invalid.closest<HTMLElement>("[data-studio-step]");if(!quick&&section){setStep(Number(section.dataset.studioStep));requestAnimationFrame(()=>invalid.reportValidity());}else invalid.reportValidity();return;}}
    if(!invitesReady){setStep(2);return;}
    onSubmit({name,slug,capacity,interior,activities,...(!initial?{...invitationPayload(selection),place_id:place||null,new_place_name:newPlaceName.trim()||null}:{})});
  }
  if(!studioMode)return <form className={styles.form} onSubmit={submit}>
    <label>{t("room.name")}<input required maxLength={80} value={name} onChange={e=>setName(e.target.value)}/></label>
    <label>{t("room.slug")}<input required minLength={3} maxLength={48} pattern="[a-z0-9][a-z0-9-]*[a-z0-9]" disabled={!!initial} value={slug} onChange={e=>setSlug(e.target.value)}/></label>
    <label>{t("room.capacity")}<input required type="number" min={2} max={interior==="gazebo_v19"?Math.min(6,ceiling):ceiling} value={capacity} onChange={e=>{const value=Number(e.target.value);setCapacity(value);onCapacity?.(value);}}/></label>
    <label>{t("room.interior")}<select value={interior} onChange={e=>chooseInterior(e.target.value as Interior)}>{choices.map(id=><option key={id} value={id}>{t(`interior.${id}`)}</option>)}</select></label>
    {!initial&&<><PlaceChoice place={place} newName={newPlaceName} onPlace={setPlace} onName={setNewPlaceName}/><CirclePicker value={selection} onChange={setSelection} account={inviteAccount}/></>}
    <CatalogueSettings value={activities} onChange={setActivities}/>
    <button type="submit" disabled={busy||!invitesReady}>{t(initial?"room.save":"room.create")}</button>
  </form>;
  return <form ref={formRef} className={platformStyles.experienceForm} onSubmit={submit} noValidate>
    <div className={platformStyles.experienceActions}><PlatformButton variant="quiet" aria-pressed={!quick} onClick={()=>setQuick(false)}>{t("platform.studio_guided")}</PlatformButton><PlatformButton variant="quiet" aria-pressed={quick} onClick={()=>setQuick(true)}>{t("platform.studio_quick")}</PlatformButton></div>
    {!quick&&<ol className={platformStyles.studioSteps} aria-label={t("platform.studio_guided")}>{stepLabels.map((key,index)=><li key={key} aria-current={index===step?"step":undefined}><span>{index+1}</span>{t(key)}</li>)}</ol>}
    <section hidden={!quick&&step!==0} data-studio-step="0" className={platformStyles.experienceForm}><h3>{t(stepLabels[0])}</h3>
      <PlatformField label={t("room.name")}><PlatformInput required maxLength={80} value={name} onChange={e=>setName(e.target.value)}/></PlatformField>
      <PlatformField label={t("room.slug")}><PlatformInput required minLength={3} maxLength={48} pattern="[a-z0-9](?:[a-z0-9]|-)*[a-z0-9]" value={slug} onChange={e=>setSlug(e.target.value)}/></PlatformField>
      <PlatformField label={t("room.capacity")}><PlatformInput required type="number" min={2} max={interior==="gazebo_v19"?Math.min(6,ceiling):ceiling} value={capacity} onChange={e=>{const value=Number(e.target.value);setCapacity(value);onCapacity?.(value);}}/></PlatformField>
    </section>
    <section hidden={!quick&&step!==1} data-studio-step="1" className={platformStyles.experienceForm}><h3>{t(stepLabels[1])}</h3>
      <div className={platformStyles.studioChoices} role="group" aria-label={t("room.interior")}>{choices.map(id=><button type="button" className={platformStyles.studioChoice} aria-pressed={id===interior} key={id} onClick={()=>chooseInterior(id)}><span className={platformStyles.studioCover}><RoomCover interior={id}/></span><span>{t(`interior.${id}`)}</span></button>)}</div>
    </section>
    <section hidden={!quick&&step!==2} data-studio-step="2" className={platformStyles.experienceForm}><h3>{t(stepLabels[2])}</h3><PlaceChoice place={place} newName={newPlaceName} onPlace={setPlace} onName={setNewPlaceName}/><CirclePicker value={selection} onChange={setSelection} account={inviteAccount}/></section>
    <section hidden={!quick&&step!==3} data-studio-step="3" className={platformStyles.experienceForm}><h3>{t(stepLabels[3])}</h3><CatalogueSettings value={activities} onChange={setActivities}/><div className={platformStyles.studioSummary}><strong>{name}</strong><span>{slug}</span><span>{t(`interior.${interior}`)} · {t("hub.capacity",{count:capacity})}</span><span role="status">{invitesReady?t("experience.invite_selected",{count:invitationCount}):t("experience.invite_unavailable")}</span></div></section>
    <div className={platformStyles.experienceActions}>{!quick&&step>0&&<PlatformButton disabled={busy} onClick={()=>setStep(old=>old-1)}>{t("platform.previous")}</PlatformButton>}{quick||step===3?<PlatformButton variant="primary" disabled={busy||!invitesReady} type="submit">{t("room.create")}</PlatformButton>:<PlatformButton variant="primary" disabled={busy} onClick={next}>{t("platform.next")}</PlatformButton>}</div>
  </form>;
}
function PlatformAdmin({ identity, busy, run }: { identity: Identity; busy: boolean; run: (path: string, body: object) => Promise<void> }) {
  const [uid, setUid] = useState(""); const [limits, setLimits] = useState<Limits>(identity.limits);
  return <PlatformPageLayout>
    <PlatformPageHeader title={t("admin.title")}/>
    <div className={platformStyles.experienceZones}>
      <section className={platformStyles.experiencePanel}><h3>{t("platform.creator_access")}</h3>
        <form className={platformStyles.experienceForm} onSubmit={e=>{e.preventDefault();if(uid.trim())void run("admin/approval",{...command(),uid:uid.trim(),approved:true});}}>
          <PlatformField label={t("admin.uid")}><PlatformInput required maxLength={128} value={uid} onChange={e=>setUid(e.target.value)} disabled={busy}/></PlatformField>
          <PlatformButton variant="primary" type="submit" disabled={busy||!uid.trim()}>{t("admin.approve")}</PlatformButton>
          <PlatformButton disabled={busy||!uid.trim()} onClick={()=>{if(window.confirm(t("platform.confirm_revoke")))void run("admin/approval",{...command(),uid:uid.trim(),approved:false});}}>{t("admin.revoke")}</PlatformButton>
        </form>
      </section>
      <section className={platformStyles.experiencePanel}><h3>{t("platform.limits")}</h3>
        <form className={platformStyles.experienceForm} onSubmit={e=>{e.preventDefault();void run("admin/limits",{...command(),...limits});}}>
          {(Object.keys(limits) as (keyof Limits)[]).map(key=><PlatformField key={key} label={t(`limit.${key}`)}><PlatformInput required type="number" min={key==="storage_rooms"||key==="active_rooms"?1:2} max={{storage_rooms:300,active_rooms:30,active_participants:100,capacity_ceiling:10}[key]} value={limits[key]} onChange={e=>setLimits(old=>({...old,[key]:Number(e.target.value)}))} disabled={busy}/></PlatformField>)}
          <PlatformButton variant="primary" type="submit" disabled={busy}>{t("room.save")}</PlatformButton>
        </form>
      </section>
    </div>
    <CatalogueAdmin/>
  </PlatformPageLayout>;
}
function MemberRow({ item, person, owner, busy, action }: { person?: RoomPerson; item: NonNullable<Room["members"]>[number]; owner: boolean; busy: boolean; action: (name: string, data: object) => void }) {
  const [roles, setRoles] = useState<Role[]>(item.roles);
  return <li className={styles.member}><strong>{person?.display_name||t("retro.guest")}</strong> <span>{t(item.owner ? "role.owner" : item.status === "active" ? "role.member" : item.status === "blocked" ? "member.blocked" : "member.removed")}</span>
    {!item.owner && <>{owner && item.status === "active" && <><div className={styles.roles}>{ROLES.map(role => <label key={role}><input type="checkbox" checked={roles.includes(role)} onChange={e => setRoles(old => e.target.checked ? [...old, role] : old.filter(v => v !== role))} />{t(`role.${role}`)}</label>)}</div><button disabled={busy} onClick={() => action("roles", { uid: item.uid, roles })}>{t("room.save")}</button><button disabled={busy} onClick={() => action("propose_transfer", { uid: item.uid })}>{t("member.transfer")}</button></>}
    {item.status === "active" && <><button disabled={busy} onClick={() => action("remove", {uid:item.uid})}>{t("member.remove")}</button><button disabled={busy} onClick={() => action("block", {uid:item.uid})}>{t("member.block")}</button></>}
    {item.status === "blocked" && <button disabled={busy} onClick={() => action("unblock", {uid:item.uid})}>{t("member.unblock")}</button>}</>}
  </li>;
}
function RoomPanel({ room, identity, busy, run, invitation, profiles=[], mode="manage" }: { profiles?: RoomPerson[]; room: Room; identity: Identity; busy: boolean; run: (path: string, data: object) => Promise<void>; invitation: string; mode?: "manage"|"invite" }) {
  const [target, setTarget] = useState(""); const [kind, setKind] = useState<"uid" | "email">("email"); const [days, setDays] = useState(7);
  const [copied, setCopied] = useState(false);
  const [archiveConfirm,setArchiveConfirm]=useState(false);
  function action(name: string, data: object = {}) { void run(`rooms/${room.slug}/${name}`, { ...command(), version: room.version, ...data }); }
  const link = typeof window === "undefined" ? `${ROOM_ROOT}/r/${room.slug}` : `${window.location.origin}${ROOM_ROOT}/r/${room.slug}`;
  return <>
    {mode==="manage"&&<FormPanel title={room.name}><p>{room.status === "archived" ? t("room.archived") : t("room.lounge")}</p><p>{t("room.capacity")}: {room.capacity}</p><p>{t(`interior.${room.interior}`)}</p><label>{t("room.link")}<input readOnly value={link} onFocus={e => e.currentTarget.select()} /></label><button type="button" onClick={() => { void navigator.clipboard.writeText(link).then(() => setCopied(true)).catch(() => setCopied(false)); }}>{t(copied ? "room.copied" : "room.copy")}</button></FormPanel>}
    {archiveConfirm&&<PostcardDialog title={t("room.archive_confirm")} close={()=>setArchiveConfirm(false)}><button type="button" onClick={()=>{setArchiveConfirm(false);action("archive");}}>{t("room.archive")}</button><button type="button" onClick={()=>setArchiveConfirm(false)}>{t("company.close")}</button></PostcardDialog>}{mode==="manage"&&room.is_owner && <FormPanel title={t("room.manage")}>{room.status === "active" ? <><RoomForm key={room.version} initial={room} ceiling={identity.limits.capacity_ceiling} busy={busy} onSubmit={({name,capacity,interior,activities}) => action("update", {name,capacity,interior,activities})} /><button disabled={busy} onClick={() => setArchiveConfirm(true)}>{t("room.archive")}</button></> : <button disabled={busy} onClick={() => action("restore")}>{t("room.restore")}</button>}</FormPanel>}
    {mode==="manage"&&!room.is_owner && room.status === "active" && room.roles.includes("designer") && <FormPanel title={t("room.interior")}><select aria-label={t("room.interior")} value={room.interior} disabled={busy} onChange={e => action("design", {interior:e.target.value})}>{(INTERIORS.includes(room.interior)?INTERIORS:[room.interior,...INTERIORS]).map(id => <option key={id} value={id}>{t(`interior.${id}`)}</option>)}</select></FormPanel>}
    {mode==="invite"&&room.status === "active" && room.can_invite && <details open={invitation?true:undefined}><summary>{t("retro.link_invite")}</summary><FormPanel title={t("invite.title")}><form className={styles.form} onSubmit={e => { e.preventDefault(); action("invite", {target_kind:kind,target,days}); }}><label>{t("invite.kind")}<select value={kind} onChange={e => { setKind(e.target.value as "uid"|"email");setTarget(""); }}><option value="email">{t("auth.email")}</option><option value="uid">UID</option></select></label><label>{t("invite.target")}<input required type={kind === "email" ? "email" : "text"} maxLength={254} value={target} onChange={e => setTarget(e.target.value)} /></label><label>{t("invite.days")}<input type="number" required min={1} max={30} value={days} onChange={e => setDays(Number(e.target.value))} /></label><button disabled={busy}>{t("invite.create")}</button></form>{invitation && <><p>{t("invite.once")}</p><input aria-label={t("invite.link")} readOnly value={invitation} onFocus={e => e.currentTarget.select()} /><button onClick={() => { void navigator.clipboard.writeText(invitation).catch(() => undefined); }}>{t("room.copy")}</button></>}<ul>{room.invites?.map(item => <li key={item.id}>{t(item.status === "pending" ? "invite.pending" : item.status === "consumed" ? "invite.consumed" : "invite.revoked")} — {new Date(item.expires_at_ms).toLocaleDateString("ru")} {item.status === "pending" && <button disabled={busy} onClick={() => action("revoke_invite", {invite_id:item.id})}>{t("invite.revoke")}</button>}</li>)}</ul></FormPanel></details>}
    {mode==="manage"&&room.status === "active" && room.members && <FormPanel title={t("member.title")}><ul className={styles.members}>{room.members.map(item => <MemberRow key={`${room.version}:${item.uid}`} item={item} person={profiles.find(p=>p.uid===item.uid)} owner={room.is_owner} busy={busy} action={action} />)}</ul></FormPanel>}
    {mode==="manage"&&room.status === "active" && room.transfer && <FormPanel title={t("member.transfer")}>{room.transfer.target === identity.uid ? <button disabled={busy} onClick={() => action("accept_transfer", {transfer_id:room.transfer?.id})}>{t("member.accept")}</button> : <button disabled={busy} onClick={() => action("cancel_transfer")}>{t("member.cancel")}</button>}</FormPanel>}
  </>;
}
// Stable component identity; action callbacks run only through event handlers.
function RoomManagement({identity,room,busy,run,invitation,profiles}:RoomManagementProps) {
  return <><RoomPanel room={room} identity={identity} busy={busy} run={run} invitation={invitation} profiles={profiles}/><RoomPanel room={room} identity={identity} busy={busy} run={run} invitation={invitation} mode="invite"/></>;
}

export function SamePlaceRoomCore({ slug, token, authenticate, signOut }: Props) {
  const router=useRouter();
  const {palette,choose}=usePalette();
  const [page,setPage]=useState<HubPage>("places");
  const hubRail=useHubRail();
  const [hubFilter,setHubFilter]=useState<CatalogueFilter>("all");
  const [hubQuery,setHubQuery]=useState("");
  const [loadedCatalogueRevision,setLoadedCatalogueRevision]=useState(-1);
  const [selectedGroup,setSelectedGroup]=useState<string|null>(null);
  const [groupsBusy,setGroupsBusy]=useState(false),[groupsError,setGroupsError]=useState("");
  const groupPending=useRef(false);
  const [section,setSection]=useState<"places"|"friends"|"games"|"profile"|"calendar">("places");
  const navigate=useCallback((item: typeof page)=>{setPage(item);if(item==="places"||item==="friends"||item==="games"||item==="profile"||item==="calendar")setSection(item);else if(item==="workshop")setSection("places");else if(item==="notifications")setSection("friends");},[]);
  function hubNavigate(item:HubPage,filter?:CatalogueFilter){
    if(filter){setHubFilter(filter);if(filter!=="group")setSelectedGroup(null);}
    if(window.location.hash!==`#${item}`)window.location.hash=item;
    navigate(item);
  }
  const [profiles,setProfiles]=useState<RoomPerson[]>([]);
  const [scale,setScale]=useState(100);
  useEffect(()=>{const sync=()=>{const name=window.location.hash.slice(1);if(!name&&!slug&&!token){navigate("places");return;}if(name==="friends"||name==="workshop"||name==="profile"||name==="notifications"||name==="statistics"||name==="places"||name==="games"||name==="calendar"||name==="platform"||name==="unfinished")navigate(name);};queueMicrotask(sync);window.addEventListener("hashchange",sync);return()=>window.removeEventListener("hashchange",sync);},[navigate,slug,token]);
  const [accountRecord,setAccountRecord]=useState<{uid:string;value:Social;receivedAt:number;revision:number}|null>(null);
  const [accountIssue,setAccountIssue]=useState<{uid:string;error:string;revision:number}|null>(null);
  const [accountRevision,setAccountRevision]=useState(0);
  const [draftInterior,setDraftInterior]=useState<Interior>("window_house");
  const draftScene=templateScene(draftInterior);
  const [draftCapacity,setDraftCapacity]=useState(3);
  const shell=useRef<HTMLElement>(null);
  useEffect(()=>{const root=shell.current;if(!root)return;
    const dismiss=(event:PointerEvent)=>{const target=event.target;if(!(target instanceof Node))return;root.querySelectorAll<HTMLDetailsElement>('details[data-dismiss-outside][open]').forEach(menu=>{if(!menu.contains(target))menu.open=false;});};
    const escape=(event:KeyboardEvent)=>{if(event.key!=="Escape"||root.querySelector("dialog[open]"))return;root.querySelectorAll<HTMLDetailsElement>('details[data-dismiss-outside][open]').forEach(menu=>{menu.open=false;});};
    document.addEventListener("pointerdown",dismiss,true);document.addEventListener("keydown",escape);return()=>{document.removeEventListener("pointerdown",dismiss,true);document.removeEventListener("keydown",escape);};
  },[]);
  const [identity, setIdentity] = useState<Identity | null>(null); const [catalogue, setCatalogue] = useState<Catalogue | null>(null); const [room, setRoom] = useState<Room | null>(null);
  const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [invitation, setInvitation] = useState(""); const [revision, setRevision] = useState(0);
  const inFlight = useRef(false);
  const permissionEpoch = useRef(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const person = await roomRequest<Identity>("identity", undefined, controller.signal);
        if (!controller.signal.aborted) setIdentity(person);
        const data = token ? null : slug ? await roomRequest<Room>(`rooms/${slug}`, undefined, controller.signal) : await roomRequest<Catalogue>("social/catalogue", undefined, controller.signal);
        if (!controller.signal.aborted) { setIdentity(person); if (slug) setRoom(data as Room); else {const next=data as Catalogue | null;setCatalogue(old=>{if(!next?.room_groups||old?.uid!==next.uid||!old.room_groups||old.room_groups.revision<=next.room_groups.revision)return next;return {...next,room_groups:projectGroupSnapshot(old.room_groups,next.rooms)};});setLoadedCatalogueRevision(revision);} setError(""); }
      } catch (cause) {
        if (!controller.signal.aborted) { if (cause instanceof RoomRequestError && cause.status === 401) setIdentity(null); setRoom(null); setCatalogue(null); setError(errorMessage(cause)); }
      } finally { if (!controller.signal.aborted) setLoading(false); }
    }
    void load(); return () => controller.abort();
  }, [slug, token, revision]);
  const uid=identity?.uid;
  const account=accountRecord&&accountRecord.uid===uid?accountRecord.value:null;
  const hubActive=Boolean(identity&&catalogue&&catalogue.uid===uid&&!slug&&!token&&!room);
  const platformOwner=canManagePlatform(identity);
  const {appearance,chooseAppearance,appearanceDisabled,appearanceFailed,legacyAppearance}=useHubAppearance(hubActive?uid:undefined,account?.appearance,hubActive&&account!==null);
  const setAccount=useCallback((value:Social)=>{if(uid){setAccountRecord({uid,value,receivedAt:Date.now(),revision:accountRevision});setAccountIssue(null);}},[uid,accountRevision]);
  useEffect(()=>{if(!uid)return;const abort=new AbortController();void roomRequest<Social>("social/me",undefined,abort.signal).then(value=>{if(!abort.signal.aborted)setAccount(value);}).catch(cause=>{if(!abort.signal.aborted)setAccountIssue({uid,error:errorMessage(cause),revision:accountRevision});});return()=>abort.abort();},[uid,accountRevision,setAccount]);
  const socialRail=useSocialRail();
  const hubUid=hubActive&&catalogue?.uid===uid?uid:undefined;
  const socialActivity=useHubActivity(hubUid,!!hubUid,page==="calendar"||page==="places"&&socialRail.open,`${revision}:${accountRevision}`);
  const now=useLocalClock(!!hubUid);
  const accountFresh=accountRecord&&accountRecord.uid===hubUid&&accountRecord.revision===accountRevision?accountRecord:null;
  const hubAccountError=accountIssue&&accountIssue.uid===hubUid&&accountIssue.revision===accountRevision?accountIssue.error:"";
  const refreshAccount=useCallback(()=>setAccountRevision(n=>n+1),[]);
  const visibleSlugs=new Set(catalogue?.rooms.filter(item=>item.status==="active").map(item=>item.slug)??[]);
  const accountData=accountFresh&&loadedCatalogueRevision===revision&&!hubAccountError?{...accountFresh.value,notices:accountFresh.value.notices.filter(notice=>visibleSlugs.has(notice.slug))}:null;
  const hubAccount:AccountSource={data:accountData,error:hubAccountError,loading:!accountData&&!hubAccountError,receivedAt:accountData?accountFresh?.receivedAt??null:null,refresh:refreshAccount};
  const groupSnapshot=catalogue?.uid===uid?catalogue?.room_groups:undefined;
  async function changeGroup(action:GroupAction){
    if(!uid||!groupSnapshot||groupPending.current||loadedCatalogueRevision!==revision)return false;
    const epoch=permissionEpoch.current;
    groupPending.current=true;setGroupsBusy(true);setGroupsError("");
    try{
      const value=await roomRequest<RoomGroups>("social/room_groups",{...command(),revision:groupSnapshot.revision,...action});
      if(epoch!==permissionEpoch.current)return false;
      setCatalogue(old=>old&&old.uid===uid?{...old,room_groups:projectGroupSnapshot(acceptGroupSnapshot(old.room_groups,value),old.rooms)}:old);
      if(action.action==="delete"&&action.group_id===selectedGroup){setSelectedGroup(null);setHubFilter("all");}
      return true;
    }catch(cause){
      if(epoch!==permissionEpoch.current)return false;
      if(cause instanceof RoomRequestError){
        if(cause.status===401){setIdentity(null);setRoom(null);setCatalogue(null);return false;}
        if(cause.status===409||cause.status===404||cause.status===403)setRevision(n=>n+1);
        setGroupsError(cause.code==="GROUP_LIMIT"?t("hub.group_limit"):cause.code==="GROUP_NAME_CONFLICT"?t("hub.group_duplicate"):cause.code==="GROUP_NOT_FOUND"?t("hub.group_missing"):errorMessage(cause));
      }else setGroupsError(errorMessage(cause));
      return false;
    }finally{groupPending.current=false;setGroupsBusy(false);}
  }
  const groupControls={snapshot:groupSnapshot??emptyGroups,busy:groupsBusy||!groupSnapshot||loadedCatalogueRevision!==revision,error:groupsError,act:changeGroup};
  function selectGroup(id:string){setSelectedGroup(id);setHubQuery("");hubNavigate("places","group");}
  function updateFavourite(id:string,enabled:boolean){setAccountRecord(old=>old&&old.uid===uid?{...old,value:{...old.value,favourites:enabled?[...old.value.favourites.filter(item=>item!==id),id]:old.value.favourites.filter(item=>item!==id)}}:old);}
  async function run(path: string, data: object) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(""); setInvitation("");
    const epoch = permissionEpoch.current;
    try {
      const result = await roomRequest<Room>(path, data);
      if (epoch !== permissionEpoch.current) return;
      if (result.invitation_token) setInvitation(`${window.location.origin}${ROOM_ROOT}/j#${result.invitation_token}`);
      if (path === "redeem" && result.slug) { router.replace(`${ROOM_ROOT}/r/${result.slug}`); return; }
      if (slug && result.slug === slug) setRoom(result);
      else setRevision(old => old + 1);
    } catch (cause) {
      setError(errorMessage(cause));
      if (cause instanceof RoomRequestError && cause.status === 401) { setIdentity(null);setRoom(null);setCatalogue(null); }
    } finally { inFlight.current = false;setBusy(false); }
  }
  async function refreshRoom() {
    if (!slug) return;
    const epoch = permissionEpoch.current;
    try { const value = await roomRequest<Room>(`rooms/${slug}`); if (epoch === permissionEpoch.current) setRoom(value); }
    catch (cause) {
      if(epoch!==permissionEpoch.current)return;
      if(cause instanceof RoomRequestError&&[403,404].includes(cause.status)){denyRoom();return;}
      setError(errorMessage(cause));
    }
  }
  function denyRoom() { permissionEpoch.current++; setRoom(null); setInvitation(""); setError(t("error.ACCESS_DENIED")); }
  const [leaveTarget,setLeaveTarget]=useState<string|null>(null);
  function guardLeave(event:MouseEvent<HTMLAnchorElement>,href:string){if(room?.status==="active"){event.preventDefault();setLeaveTarget(href);return false;}return true;}
  async function logout(event?: FormEvent) { event?.preventDefault();if(event&&room?.status==="active"){setLeaveTarget("logout");return;} permissionEpoch.current++; setIdentity(null);setRoom(null);setCatalogue(null);setAccountRecord(null);setAccountIssue(null);setRevision(n=>n+1);setAccountRevision(n=>n+1);setInvitation(""); try { await signOut(); window.location.reload(); } catch { setError(t("error.UNAVAILABLE")); } }
  function fullscreen(){if(document.fullscreenElement)void document.exitFullscreen().catch(()=>undefined);else void shell.current?.requestFullscreen?.().catch(()=>undefined);}
  const accountName=account?.directory_name||account?.account_name||account?.nickname||t("retro.guest");
  const admin=room&&identity?<RoomPanel profiles={profiles} room={room} identity={identity} busy={busy} run={run} invitation={invitation}/>:null;
  const invite=room&&identity?<RoomPanel room={room} identity={identity} busy={busy} run={run} invitation={invitation} mode="invite"/>:null;
  return <section ref={shell} data-palette={palette} data-social-hub={hubActive?"true":undefined} data-hub-scheme={hubActive?appearance.scheme:undefined} data-hub-mode={hubActive?appearance.mode:undefined} data-reduced-effects={hubActive&&appearance.reduced_effects?"true":undefined} className={`${styles.shell} ${room?.status==="active"?styles.roomShell:""} ${hubActive?hubStyles.hub:""}`} style={{minHeight:"100dvh",...(room?.status==="active"?{height:"100dvh"}:{})}} lang="ru" aria-labelledby="sameplace-title">
    <AppHeader className={styles.topbar}><Link href="/" onClick={e=>guardLeave(e,"/")} className={`${styles.brand} brand-mark`} aria-label={t("retro.home")} title={t("retro.home")}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#ff5733" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m3 10 9-7 9 7v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 21v-8h6v8"/></svg><span>ALEXTYM.COM</span></Link><Link href={`${ROOM_ROOT}/rooms#places`} onClick={e=>{if(guardLeave(e,`${ROOM_ROOT}/rooms#places`))navigate("places");}} className={styles.wordmark}><Image src="/sameplace-mark.svg" width={43} height={43} alt=""/><div className={styles.wordmarkText}><h1 id="sameplace-title"><svg viewBox="0 0 180 25" role="img" aria-label="Same Place"><text x="0" y="20" textLength="180" lengthAdjust="spacingAndGlyphs">Same Place</text></svg></h1><small><svg viewBox="0 0 180 14" role="img" aria-label={t("foundation.motto")}><text x="0" y="11" textLength="180" lengthAdjust="spacingAndGlyphs">{t("foundation.motto")}</text></svg></small></div></Link>{hubActive?<div className={hubStyles.headerCenter}><HubSearch query={hubQuery} onQuery={setHubQuery} onSubmit={()=>{if(page!=="places"||hubFilter==="places")hubNavigate("places","all");}}/><HubBell account={hubAccount} invitations={socialActivity.invitations} now={now} onOpen={()=>hubNavigate("notifications")}/></div>:<nav aria-label={t("retro.navigation")}>
      {identity&&(["places","friends","games","calendar"] as const).map(item=>slug||token?<Link key={item} prefetch={false} href={`${ROOM_ROOT}/rooms#${item}`} onClick={e=>guardLeave(e,`${ROOM_ROOT}/rooms#${item}`)}><RoomIcon name={item==="places"?"locations":item==="friends"?"friends":item==="calendar"?"calendar":"games"}/><span>{t(`retro.${item}`)}</span></Link>:<button type="button" key={item} aria-pressed={section===item} onClick={()=>navigate(item)}><RoomIcon name={item==="places"?"locations":item==="friends"?"friends":item==="calendar"?"calendar":"games"}/><span>{t(`retro.${item}`)}</span></button>)}
    </nav>}{!hubActive&&platformOwner&&<Link className={styles.platformAdminLink} href={`${ROOM_ROOT}/rooms#platform`} onClick={e=>{if(guardLeave(e,`${ROOM_ROOT}/rooms#platform`))navigate("platform");}}><RoomIcon name="manage"/><span>{t("admin.title")}</span></Link>}<div className={styles.account}><PalettePicker value={palette} onChange={choose} hub={hubActive?appearance:undefined} onHubChange={chooseAppearance} hubDisabled={appearanceDisabled} hubFailed={appearanceFailed} legacyAppearance={legacyAppearance}/>{identity&&<><div className={styles.zoom}><button type="button" disabled={scale<=80} onClick={()=>setScale(v=>Math.max(80,v-10))} aria-label={t("company.zoom_out")}>−</button><button type="button" onClick={()=>setScale(100)} title={t("company.zoom_reset")}>{scale}%</button><button type="button" disabled={scale>=140} onClick={()=>setScale(v=>Math.min(140,v+10))} aria-label={t("company.zoom_in")}>+</button></div><button type="button" onClick={fullscreen} title={t("retro.fullscreen")} aria-label={t("retro.fullscreen")}>⛶</button><Link href={`${ROOM_ROOT}/rooms#profile`} onClick={e=>{if(guardLeave(e,`${ROOM_ROOT}/rooms#profile`))navigate("profile");}} className={styles.accountLink} aria-label={t("ui.account_settings")} title={t("ui.account_settings")}><span className={styles.accountAvatar} aria-hidden="true">{account?.photo_url?
      // eslint-disable-next-line @next/next/no-img-element
      <img src={account.photo_url} alt="" referrerPolicy="no-referrer"/>:accountName.slice(0,2).toUpperCase()}</span><span className={styles.accountName}>{accountName}</span></Link><form onSubmit={e=>void logout(e)}><button disabled={busy} type="submit" title={t("auth.logout")} aria-label={t("auth.logout")}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 17l5-5-5-5m5 5H3M13 3h7v18h-7"/></svg></button></form></>}</div></AppHeader>
    {leaveTarget&&<PostcardDialog title={t("room.leave_confirm")} close={()=>setLeaveTarget(null)}><button type="button" onClick={()=>{const target=leaveTarget;setLeaveTarget(null);if(target==="logout")void logout();else router.push(target);}}>{t("room.leave_yes")}</button><button type="button" onClick={()=>setLeaveTarget(null)}>{t("room.leave_no")}</button></PostcardDialog>}
    {loading&&<p className={styles.message} role="status">{t("room.loading")}</p>}{error&&<p className={styles.message} role="alert">{error}</p>}
    {!loading&&!identity&&<div className={styles.auth}><Login authenticate={authenticate}/></div>}
    {identity&&(token?<div className={styles.auth}><FormPanel title={t("invite.accept_title")}><p>{t("invite.accept_description")}</p><button disabled={busy} onClick={()=>void run("redeem",{...command(),token})}>{t("invite.accept")}</button></FormPanel></div>:room?room.status==="active"?<MeetingPanel key={room.id} uid={identity.uid} room={room} profiles={profiles} onProfiles={setProfiles} scale={scale} onDenied={denyRoom} onRoomChange={refreshRoom} invite={invite} reauthenticate={done=><Login authenticate={authenticate} onAuthenticated={async()=>{const next=await roomRequest<{uid:string}>("identity");if(next.uid!==identity.uid){window.location.reload();return;}done();}}/>}/>:<div className={styles.content}>{admin}</div>:catalogue?<SocialHubShell platformOwner={platformOwner} canOrganize={catalogue.rooms.some(r=>r.status==="active"&&(r.can_organize??r.is_owner))} page={page} filter={hubFilter} collapsed={hubRail.collapsed} onToggle={hubRail.toggle} onNavigate={hubNavigate} groups={groupControls} selectedGroup={selectedGroup} onGroup={selectGroup} activity={page==="places"&&socialRail.open?<SocialActivity account={hubAccount} calendar={socialActivity.calendar} rooms={loadedCatalogueRevision===revision?catalogue.rooms:[]} now={now} onClose={socialRail.toggle} onFriends={()=>hubNavigate("friends")} onCalendar={()=>hubNavigate("calendar")}/>:undefined}><div className={`${styles.content} ${page==="friends"?styles.friendsContent:""}`} style={{zoom:scale/100}}>
      {page==="platform"?(platformOwner?<><PlatformAdmin identity={identity} busy={busy} run={run}/><DesignGallery/></>:<p role="alert">{t("error.ACCESS_DENIED")}</p>):page==="places"?<><div className={hubStyles.catalogueHeading} data-default-library={hubFilter==="all"}>{hubFilter!=="all"&&<h2>{hubFilter==="group"?(groupHeading(groupSnapshot??emptyGroups,selectedGroup)??t("hub.groups")):t(hubFilter==="places"?"hub.common_places":`hub.${hubFilter}`)}</h2>}<div className={hubStyles.headingActions}><button type="button" aria-expanded={socialRail.open} onClick={socialRail.toggle}><HubIcon name="friends"/>{t("hub.social_activity")}</button><button type="button" disabled={busy||groupsBusy} onClick={()=>{setRevision(n=>n+1);setAccountRevision(n=>n+1);}}><HubIcon name="retry"/>{t("room.refresh")}</button>{catalogue.can_create&&<button type="button" className={hubStyles.primary} onClick={()=>hubNavigate("workshop")}><HubIcon name="add"/>{t("room.create")}</button>}</div></div>{hubFilter==="places"?<PlacesPanel canCreate={catalogue.can_create||catalogue.rooms.some(r=>r.can_design)} rooms={catalogue.rooms} sharedAccount={hubAccount.data}/>:<RoomLibrary key={identity.uid} rooms={catalogue.rooms} account={hubAccount.data} accountError={hubAccount.error} onRetry={()=>setAccountRevision(n=>n+1)} filter={hubFilter==="group"?"all":hubFilter} groups={groupControls} selectedGroup={hubFilter==="group"?selectedGroup:null} refreshVersion={revision} query={hubQuery} onReset={()=>{setHubQuery("");hubNavigate("places","all");}} onFavouriteChanged={updateFavourite} renderEditor={(slug,close)=><OffRoomEditor extendedAccess slug={slug} close={close} changed={()=>setRevision(n=>n+1)} identity={identity} ManagementPanel={RoomManagement}/>}/>}</>:
      page==="friends"||page==="profile"||page==="notifications"?<>{page!=="friends"&&<div className={styles.intro}><div><h2>{t(`retro.${page}`)}</h2></div></div>}<SocialPanel key={page} mode={page==="friends"?"company":page} expanded onProfile={setAccount} sharedAccount={hubAccount} sharedInvitations={socialActivity.invitations} onInvitationAccepted={()=>setRevision(n=>n+1)}/>{page==="profile"&&<Link href="/settings">{t("modern.site_settings")}</Link>}</>:
      page==="calendar"?<Calendar rooms={catalogue.rooms} sharedCalendar={socialActivity.calendar} sharedAccount={hubAccount}/>:page==="games"?<GamesCatalogue/>:page==="unfinished"?<UnfinishedGames key={identity.uid}/>:page==="statistics"?<FormPanel title={t(`retro.${page}`)}><p>{t("company.in_development")}</p></FormPanel>:
      <><PlatformPageHeader title={t("retro.workshop")}/><p className={platformStyles.experienceHint}>{t("retro.workshop_note")}</p><div className={platformStyles.studioLayout}><section className={platformStyles.experiencePanel}>{catalogue.can_create?<><h3>{t("room.create")}</h3><RoomForm studio busy={busy} inviteAccount={hubAccount} ceiling={identity.limits.capacity_ceiling} onInterior={setDraftInterior} onCapacity={setDraftCapacity} onSubmit={data=>void run("rooms",{...command(),...data})}/></>:<><p>{t("room.approval_required")}</p><CreatorRequestPanel/></>}</section><section className={platformStyles.studioPreview}><h3>{t("retro.interior_preview")}</h3><TemplatePreview scene={draftScene} capacity={Math.min(draftCapacity,identity.limits.capacity_ceiling)}/><p>{t("company.designer_note")}</p><BackdropPicker key={draftInterior} assetKey={templateBackdrop(identity.uid,draftInterior)}/></section></div><PlatformPageHeader title={t("platform.manage_spaces")}/><RoomTiles rooms={catalogue.rooms} workshop onChanged={()=>setRevision(n=>n+1)} renderEditor={(slug,close)=><OffRoomEditor slug={slug} close={close} changed={()=>setRevision(n=>n+1)} identity={identity} ManagementPanel={RoomManagement}/>}/></>}
    </div></SocialHubShell>:slug&&!loading?<div className={styles.content}><FormPanel title={t("ui.room_access_title")}><p>{t("ui.room_access_note")}</p><InvitationInbox revision={revision} slug={slug} onAccepted={()=>{setError("");setRevision(n=>n+1);}}/><Link href={`${ROOM_ROOT}/rooms`}>{t("retro.places")}</Link><button onClick={()=>setRevision(n=>n+1)}>{t("room.refresh")}</button></FormPanel></div>:null)}
  </section>;

}

export function InvalidRoomInvitation({ loading = false }: { loading?: boolean }) { return <section className={styles.shell} lang="ru"><p role={loading ? "status" : "alert"}>{t(loading ? "room.loading" : "error.INVITE_INVALID")}</p><Link prefetch={false} href={`${ROOM_ROOT}/rooms`}>{t("room.list")}</Link></section>; }
