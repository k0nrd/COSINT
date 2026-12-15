// v2.0 — Add-on « holehe » (comptes associés à une adresse e-mail).
//
// Faits vérifiés sur la source holehe 1.61 (sdist PyPI, sha256 1a02e7c1…, seule
// version publiée ; AUCUNE roue) :
//  - point d'entrée `holehe.core:main` (pas de __main__) → trio.run(maincore) ;
//  - maincore() appelle check_update() AVANT tout : requête https://pypi.org puis,
//    si la version diffère, `pip install --upgrade holehe` (Popen, hors verrou et
//    sans --require-hashes) ; si PyPI est injoignable, plantage ;
//  - `-NP` retire exactement les 4 modules « password recovery » (adobe, mail_ru,
//    odnoklassniki, samsung) : 117 sites restent vérifiés ;
//  - `--csv` écrit `holehe_<horodatage>_<email>_results.csv` dans le cwd puis
//    quitte par exit(message) → code de sortie 1 ;
//  - `--timeout` est passé tel quel (chaîne) à httpx : TOUTES les requêtes échouent.
//    Il n'est donc pas utilisé (défaut amont : 10 s).
//
// À cause de check_update, l'entrée lance HOLEHE_RUNNER (point d'entrée { code } FIXE) et JAMAIS
// holehe.core:main : le lanceur n'appelle pas maincore(), neutralise check_update et
// Popen (aucune requête à pypi.org, aucune mise à jour automatique possible), exige
// -NP, exclut nommément les 4 modules de récupération de mot de passe (117 sites
// restent) et imprime du JSON par ligne. Il n'écrit aucun fichier (pas de CSV).
// Défense en profondeur : addonRunEnv place le dossier Scripts/bin du venv en tête
// du PATH (un « pip » égaré viserait au pire le venv, jamais le Python système).
//
// Installation : holehe n'a AUCUNE roue → exception sdist NOMINATIVE : seul holehe est
// construit depuis son archive source (empreinte épinglée) ; tout le reste du verrou
// reste --only-binary. Le backend (setuptools, épinglé avec empreinte dans le même
// verrou) est installé d'abord, puis la construction se fait avec
// --no-build-isolation : pip ne télécharge rien hors du verrou.
import type { AddonCatalogEntry } from '../types'

/**
 * Lanceur Python fixe (`python -I -X utf8 -c HOLEHE_RUNNER <argv>`). Aucune valeur
 * venue de l'utilisateur n'y est interpolée : la cible n'arrive que par sys.argv.
 */
export const HOLEHE_RUNNER = [
  'import sys,json,argparse,trio,httpx',
  'from holehe import core',
  'core.check_update=None',
  'core.Popen=None',
  'NP={"adobe","mail_ru","odnoklassniki","samsung"}',
  'def emit(tag,obj):',
  '    print(tag+" "+json.dumps(obj,default=str,ensure_ascii=True),flush=True)',
  'async def run(email,timeout):',
  '    mods=core.import_submodules("holehe.modules")',
  '    sites=[f for f in core.get_functions(mods) if getattr(f,"__name__","") not in NP]',
  '    out=[];done=[0];n=len(sites)',
  '    async def one(f):',
  '        try:',
  '            await core.launch_module(f,email,client,out)',
  '        except Exception:',
  '            out.append({"name":getattr(f,"__name__","?"),"rateLimit":True,"exists":False})',
  '        done[0]+=1',
  '        if done[0]%20==0 or done[0]==n:print("checked %d/%d"%(done[0],n),file=sys.stderr,flush=True)',
  '    async with httpx.AsyncClient(timeout=timeout) as client:',
  '        async with trio.open_nursery() as nursery:',
  '            for f in sites:nursery.start_soon(one,f)',
  '    used=limited=0',
  '    for r in sorted(out,key=lambda i:str(i.get("name"))):',
  '        if r.get("exists") is True:',
  '            used+=1;emit("COSINT-HOLEHE",r)',
  '        elif r.get("rateLimit"):',
  '            limited+=1;emit("COSINT-HOLEHE",r)',
  '    emit("COSINT-HOLEHE-SUMMARY",{"checked":n,"used":used,"rate_limited":limited})',
  'p=argparse.ArgumentParser(prog="holehe",allow_abbrev=False)',
  'for o in("--only-used","--no-color","--no-clear","--csv"):p.add_argument(o,action="store_true")',
  'p.add_argument("-NP",dest="np",action="store_true")',
  'p.add_argument("-T","--timeout",type=float,default=10)',
  'p.add_argument("email")',
  'a=p.parse_args()',
  'if not a.np:sys.exit("-NP required")',
  'if not core.is_email(a.email):sys.exit("invalid email")',
  'trio.run(run,a.email,min(max(a.timeout,1.0),60.0))'
].join('\n')

export const holehe: AddonCatalogEntry = {
  id: 'holehe',
  slug: 'addon_holehe',
  name: 'Holehe',
  version: '1.61',
  repo: 'https://github.com/megadose/holehe',
  license: 'GPL-3.0-only',
  install: {
    type: 'pip',
    distribution: 'holehe',
    requirement: 'holehe==1.61',
    lockFile: 'holehe.txt',
    lockSha256: 'c1752aad48eb3f9f5b683a5589b3d4f5c7e3a458d1dfa996f67a2b0882c7c93d',
    // Construction depuis la source : bornée aux versions essayées (3.11 → 3.14).
    python: { min: [3, 11], maxExclusive: [3, 15] },
    onlyBinary: true,
    sdist: { packages: ['holehe'], buildRequires: ['setuptools'] },
    entry: { code: HOLEHE_RUNNER }
  },
  input: 'text',
  inputs: ['email'],
  targetRule: 'email',
  targetEndOfOptions: true,
  // argv compatible holehe.core:main ; HOLEHE_RUNNER accepte et ignore --csv.
  argv: ['--only-used', '--no-color', '--no-clear', '--csv', '-NP', '--', '{target}'],
  output: {
    parser: 'holehe',
    // Le lanceur n'écrit rien sur disque ; le motif reste pour l'analyseur (repli CSV).
    files: [{ pattern: 'holehe_*_results.csv', maxBytes: 4 * 1024 * 1024, maxFiles: 1 }],
    okExitCodes: [0]
  },
  timeoutMs: 300_000,
  maxFindings: 150,
  risk: 'intrusive',
  opsecNotice: true,
  contacts: {
    fr: "≈ 117 sites (formulaires d'inscription / connexion, aucun formulaire de mot de passe oublié)",
    en: '≈ 117 websites (sign-up / login forms, no forgotten-password forms)',
    pl: '≈ 117 serwisów (formularze rejestracji / logowania, bez formularzy odzyskiwania hasła)'
  },
  notice: {
    fr: "ATTENTION — outil intrusif. Holehe soumet l'adresse e-mail recherchée aux formulaires d'inscription et de connexion d'environ 117 sites pour savoir si un compte existe. Ces sites voient la requête depuis votre adresse IP, peuvent la journaliser, la bloquer ou la signaler, et leurs conditions d'utilisation l'interdisent souvent. Interroger des services au sujet d'une personne est un traitement de données personnelles (RGPD) : n'agissez que dans un cadre légal et avec un mandat. COSINT désactive les modules de récupération de mot de passe (-NP), qui enverraient un e-mail à la personne. Les indices de récupération éventuels sont masqués et ne deviennent jamais des entités. Un « compte trouvé » est un indice, pas une preuve ; beaucoup de sites répondent « limité ». Outil tiers (licence GPL-3.0) installé depuis PyPI sur votre poste ; COSINT ne le redistribue pas.",
    en: 'WARNING — intrusive tool. Holehe submits the searched e-mail address to the sign-up and login forms of about 117 websites to find out whether an account exists. These sites see the request from your IP address and may log, block or report it, and their terms of service often forbid it. Querying services about a person is processing of personal data (GDPR): only act within a legal framework and with a mandate. COSINT disables the password-recovery modules (-NP), which would send an e-mail to the person. Any recovery hints are masked and never become entities. A "found account" is a lead, not proof; many sites answer "rate limited". Third-party tool (GPL-3.0 licence) installed from PyPI on your machine; COSINT does not redistribute it.',
    pl: 'UWAGA — narzędzie inwazyjne. Holehe przesyła szukany adres e-mail do formularzy rejestracji i logowania około 117 serwisów, aby sprawdzić, czy istnieje konto. Serwisy widzą to zapytanie z Twojego adresu IP i mogą je rejestrować, blokować lub zgłaszać, a ich regulaminy często tego zabraniają. Odpytywanie serwisów o osobę to przetwarzanie danych osobowych (RODO): działaj wyłącznie w ramach prawa i na podstawie upoważnienia. COSINT wyłącza moduły odzyskiwania hasła (-NP), które wysłałyby e-mail do tej osoby. Ewentualne wskazówki odzyskiwania są zamaskowane i nigdy nie stają się encjami. „Znalezione konto” to trop, a nie dowód; wiele serwisów odpowiada „limit zapytań”. Narzędzie zewnętrzne (licencja GPL-3.0) instalowane z PyPI na Twoim komputerze; COSINT go nie rozpowszechnia.'
  },
  approxSizeMb: 30,
  notes:
    'holehe 1.61 is published on PyPI as an sdist only (no wheel, no newer release): it is the ONLY package allowed as sdist ' +
    '(sdist.packages). Its build backend setuptools 84.2.1 is pinned with its wheel hash in holehe.txt and installed first ' +
    '(--only-binary), then the lock is installed with `--require-hashes --no-deps --only-binary=:all: --no-binary=holehe ' +
    '--no-build-isolation`: nothing outside the lock is downloaded. Verified on CPython 3.14 (Windows). ' +
    'Runs use HOLEHE_RUNNER, never holehe.core:main (check_update would query pypi.org and pip-upgrade holehe outside the lock). ' +
    'Upstream --timeout is broken (string passed to httpx) and therefore not used.'
}
