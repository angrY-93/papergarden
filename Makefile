# command to run local server
.phony: serve
serve:
	/usr/bin/python3 -m http.server 5500
# Repo belongs to angrY-93 but the keychain only holds jiyinhe:
# push through gh's angrY-93 login, then switch gh back even if the push fails.
.PHONY: deploy
deploy:
	gh auth switch --user angrY-93
	git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push origin main; \
	status=$$?; gh auth switch --user jiyinhe; exit $$status
