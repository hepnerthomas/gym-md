# GYM.md

Find out what equipment a gym actually has, then give its Markdown file to your workout planner. Each location has its own `GYM.md` with a public address, equipment, sources, and a last-checked date. A partial inventory is welcome.

Srijith Padmesh proposed a simple way for people to tell Claude which equipment is available when planning a workout. [Read Srijith’s original post](https://x.com/Srijith_Padmesh/status/2129173565543231856).

## Try a gym file

- [Ironside Training — Southeast Portland, United States](gyms/us/portland/ironside-southeast-portland/GYM.md)
- [Fitness First — The Strand, London, United Kingdom](gyms/gb/london/fitness-first-the-strand/GYM.md)

Copy a file into your chat and try “I have 35 minutes at this gym. Suggest a full-body workout using the equipment listed here.” An unlisted item means nobody has documented it yet.

## Contribute

**People.** Sign in to GitHub and fill out [Add a gym](https://github.com/hepnerthomas/gym-md/issues/new?template=add-gym.yml) or [Update a gym](https://github.com/hepnerthomas/gym-md/issues/new?template=update-gym.yml). You can attach a new equipment photo on its own. Submitting the form is your last step. The project replies on your issue with the proposed file and a link a maintainer can use to open the pull request. If you want to submit a PR under your own name, use the GitHub web editor or a fork.

**Agents and Git users.** Add or edit a `GYM.md` file in a fork and open a pull request against `master`. The [contribution guide](CONTRIBUTING.md) documents paths, evidence, photo updates, and validation. The site builds from the reviewed Markdown files.

## Local preview

From the repository root, run:

```sh
python3 scripts/build.py
python3 -m http.server 8000 --bind 127.0.0.1 --directory dist
```

Open [the local directory](http://127.0.0.1:8000). Rerun the build after changing a gym file.

## Reuse

The site code uses the [MIT License](LICENSE). Original inventory contributions and the blank template are offered under [CC0 1.0](gyms/LICENSE). Linked sources and photos retain their own terms.
