# GYM.md

Find the equipment at a specific gym and give the list to your workout planner. Each location has a plain-text `GYM.md` file with equipment, sources, and the date someone last checked them.

[Browse the gym directory](https://gym-md.tech). Srijith Padmesh suggested that gyms publish their equipment lists in Markdown so he could give the file to Claude when planning a workout. [Read Srijith’s original post](https://x.com/Srijith_Padmesh/status/2129173565543231856).

## Try a gym file

Open the file for your location, copy its contents into your chat, and ask something like “I have 35 minutes at this gym. Using the equipment listed below, suggest a full-body workout.” A missing item means the directory has no information about it.

- [Ironside Training — Southeast Portland, United States](gyms/us/portland/ironside-southeast-portland/GYM.md)
- [Fitness First — The Strand, London, United Kingdom](gyms/gb/london/fitness-first-the-strand/GYM.md)

## Add your gym

[Share your gym’s equipment](https://github.com/hepnerthomas/gym-md/issues/new?template=add-gym.yml) with its location and a source. A partial list is welcome. To contribute a file or update an existing entry, follow the [contribution guide](CONTRIBUTING.md).

## Run the directory locally

Run these commands from the repository root.

```sh
python3 scripts/build.py
python3 -m http.server 8000 --directory dist
```

Open [the local directory](http://localhost:8000). Edit files under `gyms/` and rerun the build to see updates.

## Reuse

The site code uses the [MIT License](LICENSE). Original inventory contributions and the blank template are offered under [CC0 1.0](gyms/LICENSE). The linked sources retain their own terms.
