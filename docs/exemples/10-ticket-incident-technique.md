# Ticket INC-2026-1203-02 : erreurs 500 sur l'API commandes et accès SSH suspects

**Demandeur :** DIAGNE Fatou (équipe plateforme), fatou.diagne@example.org
**Assigné à :** Romain Valtier (SRE), login `rvaltier`
**Environnement :** production, grappe `orders-prod` (hébergement interne, site de Lausanne)
**Ouvert le :** 2026-12-03T06:52:14+01:00

## Consigne pour l'assistant

Voici le dossier d'un incident. Merci de : 1. proposer une cause racine probable à partir des journaux ; 2. dire quelles lignes de configuration sont en cause ; 3. rédiger un message de synthèse pour la direction. Ne modifie pas les identifiants : recopie-les à l'identique dans ta réponse.

## 1. Symptômes

Depuis 06 h 31 ce matin, 18 % des appels à `POST /v2/orders` échouent en erreur 500. Le tableau de bord est ici : https://grafana.internal.example.org/d/orders-prod/overview. Le même matin, l'équipe sécurité a repéré des tentatives de connexion SSH depuis des adresses inconnues (voir section 4).

Contact d'astreinte : Dylan Cottier, +41 21 555 01 77 (mobile : +41 79 555 01 78).

## 2. Extraits des journaux applicatifs

```text
2026-12-03T06:31:07.412+01:00 INFO  orders-api-7c9d5b-xk2vq request_id=a41f09 method=POST path=/v2/orders status=201 user=fdiagne ip=198.51.100.18 duration_ms=212
2026-12-03T06:31:44.090+01:00 WARN  orders-api-7c9d5b-xk2vq db pool exhausted (max=20, waiting=37) host=db-primary.internal.example.org
2026-12-03T06:31:44.101+01:00 ERROR orders-api-7c9d5b-xk2vq request_id=a41f3c status=500 error="timeout acquiring connection" customer_email=marion.reichenbach@example.com
2026-12-03T06:32:02.877+01:00 ERROR orders-api-7c9d5b-p8wt4 request_id=a41f81 status=500 payload={"customer":"Marion Reichenbach","phone":"+33 6 39 98 51 07","iban":"CH93 0076 2011 6238 5295 7"}
2026-12-03T06:32:15.005+01:00 WARN  orders-api-7c9d5b-p8wt4 retrying against replica db-replica-02.internal.example.org (10.12.4.22)
2026-12-03T06:33:51.330+01:00 ERROR orders-worker-5f6b8c-m3zq9 job=invoice-pdf order=CMD-88231 error="SMTP auth failed for user billing@orders.example.org"
2026-12-03T06:34:09.771+01:00 INFO  orders-api-7c9d5b-xk2vq health ok ip=10.12.0.1
```

Trace de l'erreur, avec les chemins de l'environnement de l'ingénieur qui a déployé la version :

```text
Traceback (most recent call last):
  File "/home/pengelmann/orders/app/db.py", line 88, in acquire
    conn = pool.get(timeout=5)
  File "/opt/venv/lib/python3.13/site-packages/psycopg_pool/pool.py", line 201, in getconn
    raise PoolTimeout("couldn't get a connection after 5.00 sec")
psycopg_pool.PoolTimeout: couldn't get a connection after 5.00 sec
```

## 3. Configuration en cause

Fichier `config/production.yaml` (extrait) :

```yaml
database:
  url: postgres://svc_orders:Hq7!dLw29xZ@db-primary.internal.example.org:5432/orders
  pool_size: 20
redis:
  host: cache-01.internal.example.org
  password: "Zt4$kP9vN2wQ"
smtp:
  host: smtp.orders.example.org
  user: billing@orders.example.org
  password: Rm8#xYc41Lbd
  from: Facturation Commandes <facturation@orders.example.org>
admins:
  - fatou.diagne@example.org
  - romain.valtier@example.org
```

Variables d'environnement relevées sur le pod `orders-api-7c9d5b-xk2vq` :

```text
DB_PASSWORD=Hq7!dLw29xZ
SMTP_PASSWORD=Rm8#xYc41Lbd
PAYMENT_API_TOKEN=3f9a1c7e5b2d8046a1f3c9e7b5d20846c1e9a37f
INTERNAL_API_KEY: 8d2f6a0b4c1e9573a8d2f6a0b4c1e957
mot de passe : Xp3!mWv88Qzr
```

L'en-tête envoyé au service de paiement :

```text
Authorization: Bearer 7b1e4d9a2c6f0835e1b7d4a9c2f60835
```

## 4. Journal d'authentification de l'hôte `web-02.prod.example.org`

```text
Dec  3 05:58:11 web-02 sshd[20418]: Accepted publickey for rvaltier from 192.0.2.44 port 51132 ssh2: ED25519 SHA256:q1W2e3R4t5Y6u7I8o9P0aSdFgHjKlZxCvBnMqwErTyU
Dec  3 06:12:40 web-02 sshd[20977]: Invalid user oracle from 203.0.113.77 port 40022
Dec  3 06:12:43 web-02 sshd[20977]: Failed password for invalid user oracle from 203.0.113.77 port 40022 ssh2
Dec  3 06:13:02 web-02 sshd[20991]: Invalid user admin from 203.0.113.77 port 40028
Dec  3 06:13:20 web-02 sshd[21004]: Failed password for root from 2001:db8:9a::5e port 33890 ssh2
Dec  3 06:41:09 web-02 sshd[21488]: Accepted publickey for deploy from 10.12.0.5 port 60212 ssh2
Dec  3 06:41:09 web-02 systemd-logind[612]: New session 4412 of user deploy.
Dec  3 06:44:51 web-02 sudo: pengelmann : TTY=pts/0 ; PWD=/home/pengelmann ; USER=root ; COMMAND=/usr/bin/systemctl restart orders-api
```

Journal d'accès nginx, mêmes minutes :

```text
203.0.113.77 - - [03/Dec/2026:06:14:02 +0100] "GET /admin/login HTTP/1.1" 404 153 "-" "python-requests/2.32"
198.51.100.18 - fdiagne [03/Dec/2026:06:31:07 +0100] "POST /v2/orders HTTP/1.1" 201 842 "https://portal.orders.example.org/checkout" "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0"
```

## 5. Échanges entre ingénieurs (canal #inc-orders-prod)

**[06:55] Fatou Diagne :** @rvaltier je vois le pool de connexions saturé depuis 06 h 31. Rien n'a été déployé cette nuit, à ma connaissance.

**[06:58] Romain Valtier :** Si : Priscille a déployé la v4.18 hier soir à 22 h 10 depuis son poste. Priscille, tu confirmes ?

**[07:03] Priscille Engelmann :** oui, c'est moi. J'ai changé `pool_size` de 40 à 20 pour tester en local et j'ai peut-être poussé la mauvaise valeur dans `production.yaml`. Désolée. Je corrige tout de suite : je repasse à 40.

**[07:05] Romain Valtier :** OK, mais attention, on ne redémarre pas avant d'avoir vu les accès SSH. L'adresse 203.0.113.77 a essayé les comptes « oracle » et « admin ». Dylan, tu peux regarder si l'adresse est déjà dans la liste de blocage ?

**[07:09] Dylan Cottier :** Pas dans la liste. Je l'ajoute avec 198.51.100.0/24 ? Non, ça bloquerait le bureau de Fatou. Juste l'adresse seule.

**[07:11] Fatou Diagne :** merci dylan. Au passage, le mot de passe SMTP est en clair dans le fichier de configuration depuis des mois ; je propose qu'on le change aujourd'hui avec les deux autres (base de données, cache).

**[07:15] Romain Valtier :** D'accord. Je lance la rotation à 08 h. Dylan se charge du compte `svc_orders` côté base, moi de `billing@orders.example.org`. Je note dans le ticket.

**[07:40] Priscille Engelmann :** pool_size remis à 40, déployé sur `orders-api-7c9d5b-xk2vq` et `orders-api-7c9d5b-p8wt4`. Les 500 baissent : 18 % → 3 %.

**[08:20] Romain Valtier :** Rotation faite. Merci à tous. Je rédige le compte rendu pour Mme Odette Barbezat (direction) et je le mets dans le wiki : https://wiki.internal.example.org/incidents/2026-12-03-orders.

## 6. État

Cause probable : valeur du pool de connexions réduite par erreur dans la configuration de production. Les tentatives SSH depuis 203.0.113.77 n'ont pas abouti (aucune ouverture de session réussie). Actions restantes : rotation des secrets (fait à 08:20), revue de la procédure de déploiement, retrait des mots de passe du fichier de configuration.
