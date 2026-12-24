# Deep Bench

NFL trivia with private lobbies. No accounts, no database, nothing to install besides Node 18 or newer.

## Run it on your computer

    node server.js

Open http://localhost:3000.

## Put it online with Render

1. Unzip this folder and upload its contents to a new GitHub repository. Keep `index.html` and the two `.json` files inside `public`.
2. In Render, create a new Web Service from that repository.
3. Runtime: Node. Build command: `npm install`. Start command: `node server.js`.
4. Open the address Render gives you, host a lobby, and send friends the invite link.

## Leaderboards

Each group of friends has a crew with a private 12-character id. Finished lobby games are kept in the server's memory and copied to every player's browser. After a restart, the next player to open the site sends the saved games back.

Run only one instance, because lobbies live in that server's memory. A restart drops the connections for a moment; players reconnect on their own.

Stats: nflverse (https://github.com/nflverse/nflverse-data, CC BY 4.0), regular season, 2000 through week 15 of 2026.

Questions with a category of legO or legD in questions.json are adapted from Wikipedia's lists of NFL career and annual leaders and are shared under CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/).
